#!/usr/bin/env bash
# Sets up (or updates) the notes sync API on AWS — safe to run again:
#   DynamoDB table  formatreader-notes   (on demand, expiry on `ttl`, point-in-time recovery)
#   IAM role        formatreader-notes-role (this table only, plus logs)
#   Lambda          formatreader-notes   (api/notes, bundled by scripts/build-notes-api.mjs)
#   Function URL    AWS_IAM; only the CloudFront distribution may call it (OAC)
#   CloudFront      origin "lambda-notes" + behaviour /api/notes/* (before /api/*)
# The session-signing secret is made once and kept in ~/.formatreader/notes.env (not in git).
set -euo pipefail
cd "$(dirname "$0")/.."

REGION=us-east-1
TABLE=formatreader-notes
FN=formatreader-notes
ROLE=formatreader-notes-role
DIST=$(node -p "require('./deploy.config.json').distributionId")
OAC=E1NM5SNZZDIY46 # the distribution's existing Lambda OAC (also used by /api/* feedback)
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
TAGS="Key=project,Value=formatreader"
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# ---------------------------------------------------------------- secret
mkdir -p ~/.formatreader && chmod 700 ~/.formatreader
if [ ! -f ~/.formatreader/notes.env ]; then
  echo "SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")" > ~/.formatreader/notes.env
  chmod 600 ~/.formatreader/notes.env
fi
# shellcheck disable=SC1090
. ~/.formatreader/notes.env

# ---------------------------------------------------------------- table
if ! aws dynamodb describe-table --table-name $TABLE >/dev/null 2>&1; then
  echo "• creating table $TABLE"
  aws dynamodb create-table --table-name $TABLE --billing-mode PAY_PER_REQUEST \
    --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S \
    --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE \
    --tags "$TAGS" >/dev/null
  aws dynamodb wait table-exists --table-name $TABLE
  aws dynamodb update-time-to-live --table-name $TABLE --time-to-live-specification Enabled=true,AttributeName=ttl >/dev/null
  aws dynamodb update-continuous-backups --table-name $TABLE --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true >/dev/null
fi
TABLE_ARN=$(aws dynamodb describe-table --table-name $TABLE --query Table.TableArn --output text)

# ---------------------------------------------------------------- role
if ! aws iam get-role --role-name $ROLE >/dev/null 2>&1; then
  echo "• creating role $ROLE"
  aws iam create-role --role-name $ROLE --tags "$TAGS" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
  aws iam attach-role-policy --role-name $ROLE --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
  sleep 10 # a new role takes a moment before Lambda can use it
fi
aws iam put-role-policy --role-name $ROLE --policy-name notes-table --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"dynamodb:GetItem\",\"dynamodb:PutItem\",\"dynamodb:UpdateItem\",\"dynamodb:DeleteItem\",\"dynamodb:Query\"],\"Resource\":\"$TABLE_ARN\"}]}"
ROLE_ARN=$(aws iam get-role --role-name $ROLE --query Role.Arn --output text)

# ---------------------------------------------------------------- function
node scripts/build-notes-api.mjs
(cd api/notes/dist && zip -q -X "$WORK/notes.zip" index.mjs)
ENV="Variables={TABLE=$TABLE,SECRET=$SECRET,RP_ID=formatreader.com,ORIGINS=https://formatreader.com}"
if ! aws lambda get-function --function-name $FN >/dev/null 2>&1; then
  echo "• creating function $FN"
  aws lambda create-function --function-name $FN --runtime nodejs22.x --architectures arm64 --handler index.handler \
    --role "$ROLE_ARN" --zip-file "fileb://$WORK/notes.zip" --memory-size 256 --timeout 10 \
    --environment "$ENV" --tags project=formatreader >/dev/null
  aws lambda wait function-active-v2 --function-name $FN
  aws logs create-log-group --log-group-name /aws/lambda/$FN 2>/dev/null || true
  aws logs put-retention-policy --log-group-name /aws/lambda/$FN --retention-in-days 30
else
  echo "• updating function $FN"
  aws lambda update-function-code --function-name $FN --zip-file "fileb://$WORK/notes.zip" >/dev/null
  aws lambda wait function-updated-v2 --function-name $FN
  aws lambda update-function-configuration --function-name $FN --environment "$ENV" >/dev/null
  aws lambda wait function-updated-v2 --function-name $FN
fi

# ---------------------------------------------------------------- function URL, callable only by CloudFront
if ! aws lambda get-function-url-config --function-name $FN >/dev/null 2>&1; then
  aws lambda create-function-url-config --function-name $FN --auth-type AWS_IAM >/dev/null
fi
DIST_ARN="arn:aws:cloudfront::$ACCOUNT:distribution/$DIST"
for action in lambda:InvokeFunctionUrl lambda:InvokeFunction; do
  sid="cloudfront-${action#lambda:}"
  aws lambda add-permission --function-name $FN --statement-id "$sid" --action "$action" \
    --principal cloudfront.amazonaws.com --source-arn "$DIST_ARN" >/dev/null 2>&1 || true
done
URL_HOST=$(aws lambda get-function-url-config --function-name $FN --query FunctionUrl --output text | sed -e 's#https://##' -e 's#/$##')

# ---------------------------------------------------------------- CloudFront: /api/notes/* → this function
aws cloudfront get-distribution-config --id "$DIST" > "$WORK/dist.json"
ETAG=$(node -p "require('$WORK/dist.json').ETag")
CHANGED=$(node - "$WORK/dist.json" "$URL_HOST" "$OAC" <<'JS'
const fs = require('fs');
const [file, host, oac] = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(file, 'utf8')).DistributionConfig;
let changed = false;
const origins = cfg.Origins.Items;
let origin = origins.find((o) => o.Id === 'lambda-notes');
if (!origin) {
  const feedback = origins.find((o) => o.Id === 'lambda-feedback');
  origin = JSON.parse(JSON.stringify(feedback));
  origin.Id = 'lambda-notes';
  origins.push(origin);
  cfg.Origins.Quantity = origins.length;
  changed = true;
}
if (origin.DomainName !== host || origin.OriginAccessControlId !== oac) {
  origin.DomainName = host;
  origin.OriginAccessControlId = oac;
  changed = true;
}
const behaviours = cfg.CacheBehaviors.Items ?? [];
if (!behaviours.some((b) => b.PathPattern === '/api/notes/*')) {
  const api = behaviours.find((b) => b.PathPattern === '/api/*');
  const notes = JSON.parse(JSON.stringify(api));
  notes.PathPattern = '/api/notes/*';
  notes.TargetOriginId = 'lambda-notes';
  behaviours.unshift(notes); // more specific first
  cfg.CacheBehaviors.Items = behaviours;
  cfg.CacheBehaviors.Quantity = behaviours.length;
  changed = true;
}
fs.writeFileSync(file + '.new', JSON.stringify(cfg));
console.log(changed ? 'yes' : 'no');
JS
)
if [ "$CHANGED" = yes ]; then
  echo "• updating CloudFront: /api/notes/* → $FN"
  aws cloudfront update-distribution --id "$DIST" --if-match "$ETAG" --distribution-config "file://$WORK/dist.json.new" >/dev/null
  echo "  (CloudFront takes a few minutes to deploy the change)"
fi

echo "✓ notes API ready: https://formatreader.com/api/notes/ (function $FN, table $TABLE)"

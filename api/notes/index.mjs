/**
 * AWS Lambda entry for the notes API (function URL behind CloudFront at /api/notes/*).
 * Built into api/notes/dist/index.mjs by scripts/build-notes-api.mjs; deployed by
 * scripts/setup-notes-api.sh.
 */
import { createNotesApi } from './handler.mjs';
import { dynamoStore } from './store-dynamo.mjs';

const api = createNotesApi({
  store: dynamoStore(process.env.TABLE),
  secret: process.env.SECRET,
  rpID: process.env.RP_ID,
  origins: process.env.ORIGINS.split(','),
});

export const handler = async (event) => {
  const headers = event.headers ?? {};
  const body = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body) : '';
  // CloudFront adds the visitor's address first in X-Forwarded-For.
  const ip = (headers['x-forwarded-for'] ?? '').split(',')[0].trim() || event.requestContext?.http?.sourceIp;
  const res = await api({ method: event.requestContext.http.method, path: event.rawPath, headers, body, ip });
  return {
    statusCode: res.status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(res.body),
  };
};

/**
 * DynamoDB storage for the notes API (table from scripts/setup-notes-api.sh).
 * One table, keys pk + sk, expiry attribute `ttl` (seconds):
 *   CRED#<id>        | CRED          passkey public key, counter, owner
 *   USER#<uid>       | CRED#<id>     which passkeys an account has
 *   USER#<uid>       | DATA          encrypted notes + version
 *   USER#<uid>       | WRAP#<cred>   notes key, encrypted by that passkey's PRF secret
 *   USER#<uid>       | PASS          name, salt, hash of the birthdays' auth key, notes key wrapped by the other key
 *   NAME#<name>      | NAME          which account a user name belongs to
 *   LINK#<id>        | LINK          QR link: account + notes key for a device being added (15 min)
 *   LIMIT#<key>      | N             rate-limit counter (expires)
 *   ONCE#<key>       | 1             used sign-in challenge (expires)
 * Same behaviour as store-memory.mjs.
 */
import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ApiError } from './handler.mjs';

/** @returns {import('./store-memory.mjs').Store} */
export function dynamoStore(table, now = () => Date.now()) {
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const sec = () => Math.floor(now() / 1000);
  const failed = (e) => e instanceof ConditionalCheckFailedException || e?.name === 'ConditionalCheckFailedException';
  const get = async (pk, sk) => (await db.send(new GetCommand({ TableName: table, Key: { pk, sk }, ConsistentRead: true }))).Item ?? null;
  const userItems = async (uid, prefix, withExpired = false) => {
    const out = [];
    let start;
    do {
      const r = await db.send(
        new QueryCommand({
          TableName: table,
          // DynamoDB refuses begins_with on an empty string: no prefix means every item.
          KeyConditionExpression: prefix ? 'pk = :p AND begins_with(sk, :s)' : 'pk = :p',
          ExpressionAttributeValues: prefix ? { ':p': `USER#${uid}`, ':s': prefix } : { ':p': `USER#${uid}` },
          ExclusiveStartKey: start,
        }),
      );
      out.push(...(r.Items ?? []));
      start = r.LastEvaluatedKey;
    } while (start);
    return withExpired ? out : out.filter((it) => !it.ttl || it.ttl > sec());
  };

  return {
    async once(key, seconds) {
      try {
        await db.send(new PutCommand({ TableName: table, Item: { pk: `ONCE#${key}`, sk: '1', ttl: sec() + seconds }, ConditionExpression: 'attribute_not_exists(pk) OR #t < :now', ExpressionAttributeNames: { '#t': 'ttl' }, ExpressionAttributeValues: { ':now': sec() } }));
        return true;
      } catch (e) {
        if (failed(e)) return false;
        throw e;
      }
    },
    async count(key, max, seconds) {
      try {
        // A counter that starts over once it has expired (TTL deletion can lag up to a few days).
        await db.send(
          new UpdateCommand({
            TableName: table,
            Key: { pk: `LIMIT#${key}`, sk: 'N' },
            UpdateExpression: 'SET n = if_not_exists(n, :zero) + :one, #t = if_not_exists(#t, :until)',
            ConditionExpression: 'attribute_not_exists(n) OR n < :max',
            ExpressionAttributeNames: { '#t': 'ttl' },
            ExpressionAttributeValues: { ':zero': 0, ':one': 1, ':max': max, ':until': sec() + seconds },
          }),
        );
        return true;
      } catch (e) {
        if (failed(e)) return false;
        throw e;
      }
    },
    async putCredential(id, c) {
      if ((await userItems(c.uid, 'CRED#')).length >= 20) throw new ApiError(429, 'too-many-passkeys');
      try {
        await db.send(new PutCommand({ TableName: table, Item: { pk: `CRED#${id}`, sk: 'CRED', ...c, created: now() }, ConditionExpression: 'attribute_not_exists(pk)' }));
      } catch (e) {
        if (failed(e)) throw new ApiError(409, 'exists');
        throw e;
      }
      await db.send(new PutCommand({ TableName: table, Item: { pk: `USER#${c.uid}`, sk: `CRED#${id}`, created: now() } }));
    },
    async getCredential(id) {
      const it = await get(`CRED#${id}`, 'CRED');
      return it ? { uid: it.uid, publicKey: it.publicKey, counter: it.counter ?? 0, transports: it.transports ?? [] } : null;
    },
    async setCounter(id, n) {
      await db.send(new UpdateCommand({ TableName: table, Key: { pk: `CRED#${id}`, sk: 'CRED' }, UpdateExpression: 'SET #c = :n, used = :t', ExpressionAttributeNames: { '#c': 'counter' }, ExpressionAttributeValues: { ':n': n, ':t': now() } }));
    },
    async getData(uid) {
      const it = await get(`USER#${uid}`, 'DATA');
      return it ? { ver: it.ver, blob: it.blob } : null;
    },
    async putData(uid, blob, expectVer) {
      try {
        await db.send(
          new PutCommand({
            TableName: table,
            Item: { pk: `USER#${uid}`, sk: 'DATA', ver: expectVer + 1, blob, updated: now() },
            ConditionExpression: expectVer === 0 ? 'attribute_not_exists(pk)' : 'ver = :v',
            ...(expectVer === 0 ? {} : { ExpressionAttributeValues: { ':v': expectVer } }),
          }),
        );
        return expectVer + 1;
      } catch (e) {
        if (failed(e)) throw new ApiError(409, 'conflict');
        throw e;
      }
    },
    async getWraps(uid) {
      return Object.fromEntries((await userItems(uid, 'WRAP#')).map((it) => [it.sk.slice(5), it.wrapped]));
    },
    async putWrap(uid, cred, wrapped) {
      await db.send(new PutCommand({ TableName: table, Item: { pk: `USER#${uid}`, sk: `WRAP#${cred}`, wrapped } }));
    },
    async newLink(id, seconds) {
      try {
        await db.send(new PutCommand({ TableName: table, Item: { pk: `LINK#${id}`, sk: 'LINK', ttl: sec() + seconds }, ConditionExpression: 'attribute_not_exists(pk) OR #t < :now', ExpressionAttributeNames: { '#t': 'ttl' }, ExpressionAttributeValues: { ':now': sec() } }));
        return true;
      } catch (e) {
        if (failed(e)) return false;
        throw e;
      }
    },
    async fillLink(id, uid, wrapped, seconds) {
      try {
        await db.send(
          new UpdateCommand({
            TableName: table,
            Key: { pk: `LINK#${id}`, sk: 'LINK' },
            UpdateExpression: 'SET uid = :u, wrapped = :w, #t = if_not_exists(#t, :until)',
            ConditionExpression: 'attribute_not_exists(uid) OR uid = :u',
            ExpressionAttributeNames: { '#t': 'ttl' },
            ExpressionAttributeValues: { ':u': uid, ':w': wrapped, ':until': sec() + seconds },
          }),
        );
        return true;
      } catch (e) {
        if (failed(e)) return false;
        throw e;
      }
    },
    async getLink(id) {
      const it = await get(`LINK#${id}`, 'LINK');
      return it && (!it.ttl || it.ttl > sec()) ? { uid: it.uid, wrapped: it.wrapped } : null;
    },
    async takeLink(id) {
      const r = await db.send(new DeleteCommand({ TableName: table, Key: { pk: `LINK#${id}`, sk: 'LINK' }, ReturnValues: 'ALL_OLD' }));
      const it = r.Attributes;
      return it && (!it.ttl || it.ttl > sec()) ? { uid: it.uid, wrapped: it.wrapped } : null;
    },
    async peek(key) {
      const it = await get(`LIMIT#${key}`, 'N');
      return it && (!it.ttl || it.ttl > sec()) ? (it.n ?? 0) : 0;
    },
    async getPass(uid) {
      const it = await get(`USER#${uid}`, 'PASS');
      return it ? { name: it.name, salt: it.salt, auth: it.auth, wrapped: it.wrapped, wrappedA: it.wrappedA, wrappedB: it.wrappedB } : null;
    },
    async putPass(uid, p) {
      await db.send(new PutCommand({ TableName: table, Item: { pk: `USER#${uid}`, sk: 'PASS', name: p.name, salt: p.salt, auth: p.auth, wrapped: p.wrapped, ...(p.wrappedA ? { wrappedA: p.wrappedA } : {}), ...(p.wrappedB ? { wrappedB: p.wrappedB } : {}) } }));
    },
    async getName(name) {
      return (await get(`NAME#${name}`, 'NAME'))?.uid ?? null;
    },
    async claimName(name, uid) {
      try {
        await db.send(new PutCommand({ TableName: table, Item: { pk: `NAME#${name}`, sk: 'NAME', uid }, ConditionExpression: 'attribute_not_exists(pk) OR uid = :u', ExpressionAttributeValues: { ':u': uid } }));
        return true;
      } catch (e) {
        if (failed(e)) return false;
        throw e;
      }
    },
    async releaseName(name, uid) {
      try {
        await db.send(new DeleteCommand({ TableName: table, Key: { pk: `NAME#${name}`, sk: 'NAME' }, ConditionExpression: 'uid = :u', ExpressionAttributeValues: { ':u': uid } }));
      } catch (e) {
        if (!failed(e)) throw e;
      }
    },
    async deleteUser(uid) {
      const pass = await get(`USER#${uid}`, 'PASS');
      if (pass?.name) await this.releaseName(pass.name, uid);
      for (const it of await userItems(uid, '', true)) { // expired items too: nothing of the account stays
        if (it.sk.startsWith('CRED#')) await db.send(new DeleteCommand({ TableName: table, Key: { pk: it.sk, sk: 'CRED' } }));
        await db.send(new DeleteCommand({ TableName: table, Key: { pk: `USER#${uid}`, sk: it.sk } }));
      }
    },
  };
}

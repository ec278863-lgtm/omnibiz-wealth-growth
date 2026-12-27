import request from 'supertest';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import app from '../../index';
import { config } from '../../config';

export const pdf = (text: string = randomUUID()) => Buffer.from(`%PDF-1.4\n% ${text}\ntrailer<<>>\n%%EOF\n`);
export const bearer = (sub: string, roles: string[]) =>
  `Bearer ${jwt.sign({ sub, roles }, config.jwt.secret, { issuer: config.jwt.issuer, audience: config.jwt.audience, expiresIn: 600 })}`;

export const sendFile = (auth: string, productId: string, data = pdf(), name = 'guide.pdf', type = 'application/pdf') =>
  request(app).put(`/api/v1/products/${productId}/files`).query({ name }).set('Authorization', auth).set('Content-Type', type).send(data);

/** Uploads a file as the seller and approves it as a moderator. */
export async function attachApprovedFile(sellerAuth: string, productId: string, data = pdf()) {
  const file = (await sendFile(sellerAuth, productId, data).expect(201)).body;
  await request(app).post(`/api/v1/files/${file.id}/review`).set('Authorization', bearer(randomUUID(), ['moderator']))
    .send({ decision: 'approve' }).expect(200);
  return file.id as string;
}

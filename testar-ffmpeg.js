require('dotenv').config({ path: '.env.local' });
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const fs = require('fs');

const client = new S3Client({
  region: 'auto',
  endpoint: (process.env.R2_S3_ENDPOINT || 'https://' + (process.env.R2_ACCOUNT_ID || 'SEU_ACCOUNT_ID') + '.r2.cloudflarestorage.com'),
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
  }
});

const BUCKET = process.env.R2_PRIVATE_BUCKET || 'josephmatthos';

async function main() {
  const key = 'josephmatthos/abismodocoracao/Prisão da Razão .mp3';
  console.log(`Baixando ${key}...`);
  const res = await client.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  const chunks = [];
  for await (const chunk of res.Body) chunks.push(chunk);
  fs.writeFileSync('/tmp/teste.mp3', Buffer.concat(chunks));
  console.log('✅ Salvo em /tmp/teste.mp3');
}

main().catch(console.error);

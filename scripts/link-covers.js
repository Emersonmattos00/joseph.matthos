require('dotenv').config({ path: '.env.local' });
const { neon } = require('@neondatabase/serverless');
const { S3Client, ListObjectsV2Command } = require('@aws-sdk/client-s3');

const R2_BUCKET = process.env.R2_PUBLIC_BUCKET || 'josephmatthos';
const R2_S3_ENDPOINT = process.env.R2_S3_ENDPOINT || 'https://' + (process.env.R2_ACCOUNT_ID || 'SEU_ACCOUNT_ID') + '.r2.cloudflarestorage.com';

const client = new S3Client({
  region: 'auto',
  endpoint: R2_S3_ENDPOINT,
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
  }
});

async function listAll(prefix) {
  const out = [];
  let token;
  do {
    const res = await client.send(new ListObjectsV2Command({ Bucket: R2_BUCKET, Prefix: prefix, ContinuationToken: token }));
    (res.Contents || []).forEach(o => out.push(o.Key));
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return out;
}

function normalize(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

async function main() {
  const sql = neon(process.env.DATABASE_URL);
  
  console.log('🖼️ Buscando imagens no Cloudflare R2...');
  // As imagens estão na pasta 'assets/img/' conforme visto nas suas fotos
  const images = await listAll('assets/img/');
  
  // Filtra apenas imagens (webp, jpg, png)
  const validImages = images.filter(img => /\.(webp|jpg|jpeg|png)$/i.test(img));
  
  const albums = await sql`SELECT id, title FROM albums`;
  console.log(`Encontrados ${albums.length} álbuns e ${validImages.length} imagens válidas.`);

  let linked = 0;
  let notFound = 0;

  for (const album of albums) {
    const normalizedTitle = normalize(album.title);
    
    // Tenta encontrar uma imagem que bata com o nome do álbum
    const imageKey = validImages.find(img => {
      const imgName = normalize(img.split('/').pop().replace(/\.[^.]+$/, ''));
      return imgName === normalizedTitle || imgName.includes(normalizedTitle) || normalizedTitle.includes(imgName);
    });

    if (imageKey) {
      // Atualiza a URL da capa (guardando o caminho relativo que o frontend espera)
      await sql`UPDATE albums SET cover_url = ${imageKey} WHERE id = ${album.id}`;
      console.log(`✅ ${album.title} → ${imageKey}`);
      linked++;
    } else {
      console.log(`❌ ${album.title} (imagem não encontrada)`);
      notFound++;
    }
  }

  console.log(`\n🎉 Concluído! ${linked} capas vinculadas, ${notFound} não encontradas.`);
}

main().catch(console.error);
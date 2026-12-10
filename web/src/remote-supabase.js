// A "nuvem" do motor de sincronização (sync.js), implementada com o Supabase.
// Tabela public.files e bucket "media": veja web/supabase/schema.sql.
const PAGE = 1000;
const COLUMNS = 'path,content,is_binary,hash,size,deleted,updated_at';

function check({ data, error }, what) {
  if (error) throw new Error(`Nuvem (${what}): ${error.message || error}`);
  return data;
}

export function supabaseRemote(client, userId) {
  const blobKey = (hash) => `${userId}/${hash}`;
  return {
    userId,

    async list(since) {
      const out = [];
      for (let from = 0; ; from += PAGE) {
        let q = client.from('files').select(COLUMNS).order('updated_at').order('path').range(from, from + PAGE - 1);
        if (since) q = q.gte('updated_at', since);
        const rows = check(await q, 'ler');
        out.push(...rows);
        if (rows.length < PAGE) return out;
      }
    },

    async upsert(rows) {
      const withUser = rows.map((r) => ({ ...r, user_id: userId }));
      check(await client.from('files').upsert(withUser, { onConflict: 'user_id,path' }), 'salvar');
    },

    async uploadBlob(hash, bytes, contentType) {
      const r = await client.storage.from('media').upload(blobKey(hash), new Blob([bytes], { type: contentType }), {
        upsert: true,
        contentType,
      });
      check(r, 'enviar imagem');
    },

    async downloadBlob(hash) {
      const blob = check(await client.storage.from('media').download(blobKey(hash)), 'baixar imagem');
      return new Uint8Array(await blob.arrayBuffer());
    },
  };
}

# Interface de operação — Guaianases

```bash
cp .env.example .env   # preencha VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY
npm install
npm run dev            # http://localhost:5173
npm run build
```

Requer as migrations de `../supabase/migrations` e um papel em `user_roles` para cada usuário.
O GPS só funciona em `https` ou em `localhost`.

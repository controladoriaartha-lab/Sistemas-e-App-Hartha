-- Forja de Treinos: itens tirados da lista de historico ("Aparelhos e notas" e cardio).
-- Esconder um item so o tira da lista de sugestoes: os treinos ja salvos continuam
-- com ele e ele continua valendo nas tabelas e graficos. Cada linha pertence a um
-- usuario autenticado (owner_id) e so ele enxerga/edita (RLS).

create table if not exists public.hidden_history (
  id          text not null,
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind        text not null check (kind in ('notes', 'cardio')),
  label       text not null check (length(btrim(label)) > 0),
  created_at  timestamptz not null default now(),
  primary key (owner_id, id)
);

alter table public.hidden_history enable row level security;

drop policy if exists "hidden_history_owner_all" on public.hidden_history;
create policy "hidden_history_owner_all" on public.hidden_history
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

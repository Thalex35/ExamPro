create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'Nouvelle conversation'
    check (char_length(title) between 1 and 120),
  language text not null default 'fr'
    check (language in ('fr','ht','en')),
  level_id uuid references public.levels(id),
  track_id uuid references public.tracks(id),
  subject_id uuid references public.subjects(id),
  chapter_id uuid references public.chapters(id),
  topic_id uuid references public.topics(id),
  model text,
  status text not null default 'active'
    check (status in ('active','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null check (char_length(content) between 1 and 20000),
  input_tokens integer,
  output_tokens integer,
  model text,
  created_at timestamptz not null default now()
);

create table public.ai_usage_daily (
  user_id uuid not null references public.profiles(id) on delete cascade,
  usage_date date not null default current_date,
  request_count integer not null default 0 check (request_count >= 0),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_date)
);

create table public.ai_usage_reservations (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  usage_date date not null,
  status text not null default 'reserved'
    check (status in ('reserved','completed','released')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique(id, user_id)
);

create index ai_conversations_user_updated_idx
  on public.ai_conversations(user_id, updated_at desc);
create index ai_messages_conversation_created_idx
  on public.ai_messages(conversation_id, created_at asc);

alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_usage_daily enable row level security;
alter table public.ai_usage_reservations enable row level security;

revoke all on public.ai_conversations from public, anon, authenticated;
revoke all on public.ai_messages from public, anon, authenticated;
revoke all on public.ai_usage_daily from public, anon, authenticated;
revoke all on public.ai_usage_reservations from public, anon, authenticated;

grant select on public.ai_conversations to authenticated;
grant select on public.ai_messages to authenticated;
grant all on public.ai_conversations to service_role;
grant all on public.ai_messages to service_role;
grant all on public.ai_usage_daily to service_role;
grant all on public.ai_usage_reservations to service_role;

create policy "Students read own AI conversations"
  on public.ai_conversations for select to authenticated
  using (
    user_id = auth.uid()
    and private.is_active_user()
    and private.has_role('student')
  );

create policy "Students read own AI messages"
  on public.ai_messages for select to authenticated
  using (
    exists (
      select 1
      from public.ai_conversations c
      where c.id = conversation_id
        and c.user_id = auth.uid()
    )
    and private.is_active_user()
    and private.has_role('student')
  );

create or replace function public.reserve_ai_tutor_request(
  _reservation_id uuid,
  _user_id uuid,
  _usage_date date,
  _daily_limit integer default 30
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  reserved_count integer;
begin
  if _reservation_id is null or _user_id is null or _usage_date is null or coalesce(_daily_limit, 0) < 1 then
    return null;
  end if;

  insert into public.ai_usage_daily (
    user_id,
    usage_date,
    request_count,
    input_tokens,
    output_tokens,
    updated_at
  )
  values (
    _user_id,
    _usage_date,
    1,
    0,
    0,
    now()
  )
  on conflict (user_id, usage_date) do update
  set
    request_count = public.ai_usage_daily.request_count + 1,
    updated_at = now()
  where public.ai_usage_daily.request_count < _daily_limit
  returning request_count into reserved_count;

  if reserved_count is not null then
    insert into public.ai_usage_reservations (
      id,
      user_id,
      usage_date,
      status,
      created_at
    )
    values (
      _reservation_id,
      _user_id,
      _usage_date,
      'reserved',
      now()
    )
    on conflict (id) do update
    set
      user_id = excluded.user_id,
      usage_date = excluded.usage_date,
      status = 'reserved',
      resolved_at = null;
  end if;

  return reserved_count;
end;
$$;

create or replace function public.record_ai_tutor_usage(
  _reservation_id uuid,
  _user_id uuid,
  _usage_date date,
  _input_tokens integer,
  _output_tokens integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ai_usage_reservations
  set status = 'completed', resolved_at = now()
  where id = _reservation_id
    and user_id = _user_id
    and usage_date = _usage_date
    and status = 'reserved';

  if found then
    update public.ai_usage_daily
    set
      input_tokens = input_tokens + greatest(coalesce(_input_tokens, 0), 0),
      output_tokens = output_tokens + greatest(coalesce(_output_tokens, 0), 0),
      updated_at = now()
    where user_id = _user_id
      and usage_date = _usage_date;
  end if;
end;
$$;

create or replace function public.release_ai_tutor_request(
  _reservation_id uuid,
  _user_id uuid,
  _usage_date date
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ai_usage_reservations
  set status = 'released', resolved_at = now()
  where id = _reservation_id
    and user_id = _user_id
    and usage_date = _usage_date
    and status = 'reserved';

  if not found then
    return false;
  end if;

  update public.ai_usage_daily
  set
    request_count = greatest(request_count - 1, 0),
    updated_at = now()
  where user_id = _user_id
    and usage_date = _usage_date;

  return true;
end;
$$;

revoke all on function public.reserve_ai_tutor_request(uuid, uuid, date, integer)
  from public, anon, authenticated;
revoke all on function public.record_ai_tutor_usage(uuid, uuid, date, integer, integer)
  from public, anon, authenticated;
revoke all on function public.release_ai_tutor_request(uuid, uuid, date)
  from public, anon, authenticated;

grant execute on function public.reserve_ai_tutor_request(uuid, uuid, date, integer) to service_role;
grant execute on function public.record_ai_tutor_usage(uuid, uuid, date, integer, integer) to service_role;
grant execute on function public.release_ai_tutor_request(uuid, uuid, date) to service_role;

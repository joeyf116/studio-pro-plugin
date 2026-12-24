-- One immutable snapshot per save. The row is published only after all uploads succeed.
create table public.practice_songs (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  title text not null check (length(title) between 1 and 160),
  artist text not null default '' check (length(artist)<=160),
  tuning text not null default '' check (length(tuning)<=120),
  instruments text not null check (length(instruments)<=120),
  difficulty text not null check (difficulty in ('Unrated','Easy','Intermediate','Advanced')),
  capo smallint not null check (capo between 0 and 36),
  contributor text not null check (length(contributor) between 1 and 60),
  score_name text not null check (length(score_name) between 1 and 200),
  audio_ext text not null check (audio_ext in ('','mp3','wav','aiff','aif','flac','ogg')),
  audio_size integer not null check (audio_size between 0 and 209715200 and (audio_size=0)=(audio_ext='')),
  audio_offset double precision not null check (audio_offset between -86400 and 86400),
  youtube text not null check (youtube='' or youtube ~ '^[a-zA-Z0-9_-]{11}$'),
  points jsonb not null check (jsonb_typeof(points)='array' and length(points::text)<32768),
  unique (owner_id,id)
);
create table public.practice_shares (
  song_id uuid not null,
  owner_id uuid not null default auth.uid(),
  recipient uuid not null references auth.users on delete cascade,
  primary key(song_id,recipient),
  foreign key(owner_id,song_id) references public.practice_songs(owner_id,id) on delete cascade,
  check(recipient<>owner_id)
);
create index practice_shared_inbox on public.practice_shares(recipient,song_id);
create index practice_shared_outbox on public.practice_shares(owner_id,song_id);
alter table public.practice_songs enable row level security;
alter table public.practice_shares enable row level security;
revoke all on public.practice_songs,public.practice_shares from public,anon,authenticated;
grant select,insert,delete on public.practice_songs,public.practice_shares to authenticated;
create policy "Own or received shares" on public.practice_shares for select to authenticated
 using (owner_id=(select auth.uid()) or recipient=(select auth.uid()));
create policy "Share own" on public.practice_shares for insert to authenticated
 with check(owner_id=(select auth.uid()));
create policy "Revoke own" on public.practice_shares for delete to authenticated
 using (owner_id=(select auth.uid()));
create policy "Read own or shared songs" on public.practice_songs for select to authenticated
 using (owner_id=(select auth.uid()) or id in (select song_id from public.practice_shares where recipient=(select auth.uid())));
create policy "Publish own" on public.practice_songs for insert to authenticated
 with check(owner_id=(select auth.uid()));
create policy "Remove own" on public.practice_songs for delete to authenticated
 using (owner_id=(select auth.uid()));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('practice-files','practice-files',false,16777216,array['application/octet-stream']);
create policy "Read private practice files" on storage.objects for select to authenticated
 using (bucket_id='practice-files' and (
   (storage.foldername(name))[1]=(select auth.uid())::text
   or exists (select 1 from public.practice_shares s where s.recipient=(select auth.uid())
     and s.owner_id::text=(storage.foldername(name))[1] and s.song_id::text=(storage.foldername(name))[2])));
create policy "Upload own practice files" on storage.objects for insert to authenticated
 with check (bucket_id='practice-files' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "Remove own practice files" on storage.objects for delete to authenticated
 using (bucket_id='practice-files' and (storage.foldername(name))[1]=(select auth.uid())::text);

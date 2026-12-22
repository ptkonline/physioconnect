-- =====================================================================
-- PhysioConnect – Supabase database
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- Safe to run again after an update (it replaces functions and policies).
-- =====================================================================

-- ---------- settings ----------
create or replace function public._tz() returns text language sql immutable as $$ select 'Asia/Kolkata' $$;
create or replace function public._specialties() returns text[] language sql immutable as $$
  select array['Physiotherapist','Orthopedic Physio','Sports Physio','Neuro Physio','Pediatric Physio',
               'Cardio-Respiratory Physio','Geriatric Physio','Women''s Health Physio'] $$;

-- ---------- tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('patient','doctor')),
  name text not null check (char_length(name) between 2 and 80),
  phone text not null check (phone ~ '^[0-9]{10}$'),
  email text not null default '' check (char_length(email) <= 120),
  created_at timestamptz not null default now(),
  unique (role, phone)
);
create table if not exists public.doctor_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  specialty text not null default 'Physiotherapist',
  qualification text not null default '' check (char_length(qualification) <= 120),
  experience_years int not null default 0 check (experience_years between 0 and 70),
  fee int not null default 500 check (fee between 0 and 100000),
  bio text not null default '' check (char_length(bio) <= 1000),
  clinic_name text not null default '' check (char_length(clinic_name) <= 120),
  address text not null default '' check (char_length(address) <= 300),
  city text not null default '' check (char_length(city) <= 80),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  home_visit boolean not null default false,
  accepting boolean not null default true,
  slot_minutes int not null default 30 check (slot_minutes between 10 and 180)
);
create table if not exists public.working_hours (
  doctor_id uuid not null references public.profiles(id) on delete cascade,
  weekday int not null check (weekday between 0 and 6),
  start_time text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text not null check (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  primary key (doctor_id, weekday)
);
create table if not exists public.patient_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  age int check (age between 0 and 120),
  gender text not null default '' check (gender in ('','male','female','other')),
  problem text not null default '' check (char_length(problem) <= 300),
  city text not null default '' check (char_length(city) <= 80),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180)
);
create table if not exists public.appointments (
  id bigint generated always as identity primary key,
  patient_id uuid not null references public.profiles(id) on delete cascade,
  doctor_id uuid not null references public.profiles(id) on delete cascade,
  date date not null,
  time text not null check (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  visit_type text not null default 'clinic' check (visit_type in ('clinic','home')),
  status text not null default 'requested' check (status in ('requested','confirmed','declined','cancelled','completed')),
  reason text not null default '' check (char_length(reason) <= 500),
  doctor_note text not null default '' check (char_length(doctor_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists appt_active_slot on public.appointments (doctor_id, date, time)
  where status in ('requested','confirmed');
create index if not exists appt_patient on public.appointments (patient_id, date);
create table if not exists public.conversations (
  id bigint generated always as identity primary key,
  patient_id uuid not null references public.profiles(id) on delete cascade,
  doctor_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  unique (patient_id, doctor_id)
);
create table if not exists public.messages (
  id bigint generated always as identity primary key,
  conversation_id bigint not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists msg_conv on public.messages (conversation_id, id);
create table if not exists public.exercises (
  id bigint generated always as identity primary key,
  doctor_id uuid not null references public.profiles(id) on delete cascade,
  patient_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 2 and 120),
  instructions text not null default '' check (char_length(instructions) <= 1000),
  sets_reps text not null default '' check (char_length(sets_reps) <= 120),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.exercise_logs (
  exercise_id bigint not null references public.exercises(id) on delete cascade,
  date date not null,
  primary key (exercise_id, date)
);

-- v2: payments, ratings, calls
alter table public.doctor_profiles add column if not exists upi_id text not null default '';
alter table public.doctor_profiles add column if not exists upi_name text not null default '';
alter table public.appointments add column if not exists fee int not null default 0;
alter table public.appointments add column if not exists pay_status text not null default 'unpaid';
alter table public.appointments add column if not exists pay_method text not null default '';
alter table public.appointments add column if not exists pay_ref text not null default '';
alter table public.appointments add column if not exists paid_at timestamptz;
do $$ begin
  alter table public.appointments add constraint appt_pay_status check (pay_status in ('unpaid','claimed','paid'));
exception when duplicate_object then null; end $$;
create table if not exists public.reviews (
  appointment_id bigint primary key references public.appointments(id) on delete cascade,
  doctor_id uuid not null references public.profiles(id) on delete cascade,
  patient_id uuid not null references public.profiles(id) on delete cascade,
  rating int not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists reviews_doctor on public.reviews (doctor_id, created_at);
-- Call setup messages (offer/answer/network info). Short-lived; the call itself is peer to peer.
create table if not exists public.call_signals (
  id bigint generated always as identity primary key,
  conversation_id bigint not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  sender_name text not null default '',
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('offer','answer','ice','end','decline','busy')),
  data jsonb,
  created_at timestamptz not null default now()
);
create index if not exists call_signals_time on public.call_signals (created_at);

-- v3: owner (admin) panel and platform commission
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('patient','doctor','admin'));
alter table public.appointments add column if not exists commission int not null default 0;
alter table public.appointments add column if not exists commission_settled boolean not null default false;
create table if not exists public.app_settings (
  id int primary key default 1 check (id = 1),
  commission int not null default 0 check (commission between 0 and 100000),
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
alter table public.app_settings enable row level security;  -- read/write only through functions

-- v4: call alerts on phones, exercise videos, home address, separate home fee, price list and bills
create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subs_user on public.push_subs (user_id);
alter table public.push_subs enable row level security;
-- Keys that sign the alerts. The call-push function makes them on first use; the apps can never read them.
create table if not exists public.push_keys (id int primary key default 1 check (id = 1), public_key text not null, private_key text not null);
alter table public.push_keys enable row level security;
revoke all on public.push_subs, public.push_keys from anon, authenticated;
grant select, insert, delete on public.push_subs, public.push_keys to service_role;
grant select on public.call_signals to service_role;

alter table public.exercises add column if not exists video_path text not null default '';
alter table public.exercises add column if not exists video_url text not null default '';
alter table public.doctor_profiles add column if not exists home_fee int not null default 0;  -- 0 = same as clinic fee
alter table public.doctor_profiles add column if not exists services jsonb not null default '[]'::jsonb;  -- [{name, price}]
alter table public.appointments add column if not exists visit_address text not null default '';
alter table public.appointments add column if not exists visit_lat float8;
alter table public.appointments add column if not exists visit_lng float8;
alter table public.appointments add column if not exists bill jsonb;
create sequence if not exists public.bill_no_seq;
revoke all on sequence public.bill_no_seq from anon, authenticated;
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'appointments' and column_name = 'paid_amount') then
    alter table public.appointments add column paid_amount int not null default 0;
    update public.appointments set paid_amount = fee where pay_status = 'paid';
  end if;
end $$;

-- v5: owner can make an account inactive; doctors can give stars to patients
alter table public.profiles add column if not exists blocked_at timestamptz;  -- not null = inactive, cannot use the app
create table if not exists public.patient_reviews (
  appointment_id bigint primary key references public.appointments(id) on delete cascade,
  doctor_id uuid not null references public.profiles(id) on delete cascade,
  patient_id uuid not null references public.profiles(id) on delete cascade,
  rating int not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists patient_reviews_patient on public.patient_reviews (patient_id);
alter table public.patient_reviews enable row level security;  -- read/write only through functions

-- ---------- row level security: users can only READ their own rows directly ----------
-- All writes go through the functions below (they check who is calling).
alter table public.profiles enable row level security;
alter table public.doctor_profiles enable row level security;
alter table public.working_hours enable row level security;
alter table public.patient_profiles enable row level security;
alter table public.appointments enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.exercises enable row level security;
alter table public.exercise_logs enable row level security;
alter table public.reviews enable row level security;       -- read only through functions
alter table public.call_signals enable row level security;
drop policy if exists my_signals on public.call_signals;
create policy my_signals on public.call_signals for select to authenticated using (recipient_id = auth.uid());

drop policy if exists own_profile on public.profiles;
create policy own_profile on public.profiles for select to authenticated using (id = auth.uid());
drop policy if exists own_doctor on public.doctor_profiles;
create policy own_doctor on public.doctor_profiles for select to authenticated using (user_id = auth.uid());
drop policy if exists own_hours on public.working_hours;
create policy own_hours on public.working_hours for select to authenticated using (doctor_id = auth.uid());
drop policy if exists own_patient on public.patient_profiles;
create policy own_patient on public.patient_profiles for select to authenticated using (user_id = auth.uid());
drop policy if exists my_appointments on public.appointments;
create policy my_appointments on public.appointments for select to authenticated
  using (patient_id = auth.uid() or doctor_id = auth.uid());
drop policy if exists my_conversations on public.conversations;
create policy my_conversations on public.conversations for select to authenticated
  using (patient_id = auth.uid() or doctor_id = auth.uid());
drop policy if exists my_messages on public.messages;
create policy my_messages on public.messages for select to authenticated
  using (exists (select 1 from public.conversations c where c.id = conversation_id
                 and (c.patient_id = auth.uid() or c.doctor_id = auth.uid())));
drop policy if exists my_exercises on public.exercises;
create policy my_exercises on public.exercises for select to authenticated
  using (patient_id = auth.uid() or doctor_id = auth.uid());
drop policy if exists my_exercise_logs on public.exercise_logs;
create policy my_exercise_logs on public.exercise_logs for select to authenticated
  using (exists (select 1 from public.exercises e where e.id = exercise_id
                 and (e.patient_id = auth.uid() or e.doctor_id = auth.uid())));

-- ---------- live updates ----------
do $$
declare t text;
begin
  foreach t in array array['appointments','messages','exercises','exercise_logs','call_signals'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
              when undefined_object then raise notice 'Realtime publication missing – enable Realtime in Supabase.';
    end;
  end loop;
end $$;

-- ---------- helpers ----------
-- Raises an error that the app shows to the user. PTxxx sets the HTTP status.
create or replace function public.app_fail(code int, msg text) returns void language plpgsql as $$
begin
  raise exception using errcode = 'PT' || code::text, message = msg;
end $$;

create or replace function public._active(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from profiles where id = u and blocked_at is not null) $$;
create or replace function public.is_active() returns boolean
language sql stable security definer set search_path = public as $$ select _active(auth.uid()) $$;

-- Every function starts here, so an inactive account is stopped everywhere at once.
create or replace function public._uid() returns uuid language plpgsql stable security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then perform app_fail(401, 'Please log in.'); end if;
  if not _active(u) then perform app_fail(423, 'Your account is inactive. Please contact the app owner.'); end if;
  return u;
end $$;
-- The same for direct reads and live updates.
do $$
declare t text;
begin
  foreach t in array array['profiles','doctor_profiles','working_hours','patient_profiles','appointments','conversations','messages','exercises','exercise_logs','call_signals'] loop
    execute format('drop policy if exists active_only on public.%I', t);
    execute format('create policy active_only on public.%I as restrictive for select to authenticated using ((select public.is_active()))', t);
  end loop;
end $$;

-- Average stars that doctors gave a patient.
create or replace function public._patient_stars(p uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('rating', round(avg(rating)::numeric, 1), 'reviews', count(*)) from patient_reviews where patient_id = p $$;

create or replace function public._role(u uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare r text;
begin
  select role into r from profiles where id = u;
  if r is null then perform app_fail(401, 'Account not found. Please register again.'); end if;
  return r;
end $$;

create or replace function public._min(t text) returns int language sql immutable as $$
  select split_part(t, ':', 1)::int * 60 + split_part(t, ':', 2)::int $$;

create or replace function public._km(lat1 float8, lng1 float8, lat2 float8, lng2 float8) returns float8
language sql immutable as $$
  select 2 * 6371 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))) $$;

create or replace function public._has_relation(d uuid, p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from appointments where doctor_id = d and patient_id = p)
      or exists (select 1 from conversations where doctor_id = d and patient_id = p) $$;

-- Checks a price list ([{name, price}]) or bill lines ([{name, price, qty}]).
create or replace function public._clean_items(p jsonb, with_qty boolean) returns jsonb
language plpgsql stable set search_path = public as $$
declare x jsonb; nm text; res jsonb := '[]'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 40 then perform app_fail(400, 'Please check the list (max 40 lines).'); end if;
  for x in select * from jsonb_array_elements(p) loop
    nm := btrim(coalesce(x->>'name', ''));
    if char_length(nm) < 2 or char_length(nm) > 80 then perform app_fail(400, 'Each line needs a name (2-80 letters).'); end if;
    if coalesce(x->>'price', '') !~ '^[0-9]{1,6}$' or (x->>'price')::int > 100000 then perform app_fail(400, 'Price must be 0 to 100000 (numbers only).'); end if;
    if with_qty then
      if coalesce(x->>'qty', '1') !~ '^[0-9]{1,3}$' or coalesce(x->>'qty', '1')::int not between 1 and 100 then perform app_fail(400, 'Quantity must be 1 to 100.'); end if;
      res := res || jsonb_build_object('name', nm, 'price', (x->>'price')::int, 'qty', coalesce(x->>'qty', '1')::int);
    else res := res || jsonb_build_object('name', nm, 'price', (x->>'price')::int); end if;
  end loop;
  return res;
end $$;

create or replace function public._doctor_json(d public.doctor_profiles, nm text, flat float8, flng float8) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', d.user_id, 'name', nm, 'specialty', d.specialty, 'qualification', d.qualification,
    'experience_years', d.experience_years, 'fee', d.fee, 'home_fee', d.home_fee, 'services', d.services, 'bio', d.bio, 'clinic_name', d.clinic_name,
    'address', d.address, 'city', d.city, 'lat', d.lat, 'lng', d.lng, 'home_visit', d.home_visit,
    'accepting', d.accepting and public._active(d.user_id), 'slot_minutes', d.slot_minutes, 'upi_id', d.upi_id, 'upi_name', d.upi_name,
    'rating', (select round(avg(r.rating)::numeric, 1) from public.reviews r where r.doctor_id = d.user_id),
    'reviews', (select count(*) from public.reviews r where r.doctor_id = d.user_id),
    'distance_km', case when flat is null or flng is null or d.lat is null or d.lng is null then null
                        else round(public._km(flat, flng, d.lat, d.lng)::numeric, 1) end) $$;

-- ---------- new sign-ups ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  r text := m->>'role';
  nm text := btrim(coalesce(m->>'name', ''));
  ph text := coalesce(m->>'phone', '');
  sp text := coalesce(m->>'specialty', '');
begin
  if r is null then return new; end if;  -- users created by hand in the dashboard
  if r not in ('patient','doctor','admin') then raise exception 'Invalid role'; end if;
  -- Only ONE owner account can ever be created: the first person to register in the admin app.
  if r = 'admin' then
    perform pg_advisory_xact_lock(4242);
    if exists (select 1 from profiles where role = 'admin') then raise exception 'Admin already exists'; end if;
  end if;
  insert into profiles (id, role, name, phone) values (new.id, r, left(nm, 80), ph);
  if r = 'admin' then return new; end if;
  if r = 'doctor' then
    insert into doctor_profiles (user_id, specialty)
      values (new.id, case when sp = any(_specialties()) then sp else 'Physiotherapist' end);
    insert into working_hours (doctor_id, weekday, start_time, end_time)
      select new.id, wd, '10:00', '18:00' from generate_series(1, 6) wd;
  else
    insert into patient_profiles (user_id) values (new.id);
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- my account ----------
create or replace function public.get_me() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid(); u profiles; d doctor_profiles; p patient_profiles;
begin
  select * into u from profiles where id = uid;
  if not found then perform app_fail(401, 'Account not found. Please register again.'); end if;
  if u.role = 'admin' then
    return jsonb_build_object('id', u.id, 'role', u.role, 'name', u.name, 'phone', u.phone, 'email', u.email, 'profile', '{}'::jsonb);
  end if;
  if u.role = 'doctor' then
    select * into d from doctor_profiles where user_id = uid;
    return jsonb_build_object('id', u.id, 'role', u.role, 'name', u.name, 'phone', u.phone, 'email', u.email,
      'profile', _doctor_json(d, u.name, null, null));
  end if;
  select * into p from patient_profiles where user_id = uid;
  return jsonb_build_object('id', u.id, 'role', u.role, 'name', u.name, 'phone', u.phone, 'email', u.email,
    'profile', jsonb_build_object('age', p.age, 'gender', p.gender, 'problem', p.problem, 'city', p.city, 'lat', p.lat, 'lng', p.lng) || _patient_stars(uid));
end $$;

create or replace function public.update_me(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); r text := _role(uid); v text; v_lat float8; v_lng float8;
begin
  if p ? 'name' then
    v := btrim(coalesce(p->>'name', ''));
    if char_length(v) < 2 or char_length(v) > 80 then perform app_fail(400, 'Name must be 2 to 80 characters.'); end if;
    update profiles set name = v where id = uid;
  end if;
  if p ? 'email' then
    v := btrim(coalesce(p->>'email', ''));
    if v <> '' and v !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then perform app_fail(400, 'Email is not valid.'); end if;
    update profiles set email = left(v, 120) where id = uid;
  end if;
  if p ? 'lat' or p ? 'lng' then
    v_lat := nullif(p->>'lat', '')::float8; v_lng := nullif(p->>'lng', '')::float8;
    if (v_lat is null) <> (v_lng is null) or abs(coalesce(v_lat, 0)) > 90 or abs(coalesce(v_lng, 0)) > 180 then
      perform app_fail(400, 'Invalid location.');
    end if;
    if r = 'doctor' then update doctor_profiles set lat = round(v_lat::numeric, 6), lng = round(v_lng::numeric, 6) where user_id = uid;
    else update patient_profiles set lat = round(v_lat::numeric, 6), lng = round(v_lng::numeric, 6) where user_id = uid; end if;
  end if;
  if r = 'patient' then
    update patient_profiles set
      age = case when p ? 'age' then nullif(p->>'age', '')::int else age end,
      gender = case when p ? 'gender' then coalesce(p->>'gender', '') else gender end,
      problem = case when p ? 'problem' then btrim(coalesce(p->>'problem', '')) else problem end,
      city = case when p ? 'city' then btrim(coalesce(p->>'city', '')) else city end
    where user_id = uid;
  else
    if p ? 'specialty' and not ((p->>'specialty') = any(_specialties())) then perform app_fail(400, 'Specialty is not valid.'); end if;
    if p ? 'upi_id' then
      v := btrim(coalesce(p->>'upi_id', ''));
      if v <> '' and (char_length(v) > 100 or v !~ '^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9.-]{1,40}$') then
        perform app_fail(400, 'UPI ID is not valid. It looks like name@bank (for example 9876543210@ybl).');
      end if;
      update doctor_profiles set upi_id = v where user_id = uid;
    end if;
    if p ? 'upi_name' then
      update doctor_profiles set upi_name = left(btrim(coalesce(p->>'upi_name', '')), 80) where user_id = uid;
    end if;
    if p ? 'home_fee' and (coalesce(nullif(p->>'home_fee', '')::int, 0) not between 0 and 100000) then
      perform app_fail(400, 'Home visit fee must be 0 to 100000.');
    end if;
    if p ? 'services' then update doctor_profiles set services = _clean_items(p->'services', false) where user_id = uid; end if;
    update doctor_profiles set
      home_fee = case when p ? 'home_fee' then coalesce(nullif(p->>'home_fee', '')::int, 0) else home_fee end,
      specialty = case when p ? 'specialty' then p->>'specialty' else specialty end,
      qualification = case when p ? 'qualification' then btrim(coalesce(p->>'qualification', '')) else qualification end,
      experience_years = case when p ? 'experience_years' then coalesce(nullif(p->>'experience_years', '')::int, 0) else experience_years end,
      fee = case when p ? 'fee' then coalesce(nullif(p->>'fee', '')::int, 0) else fee end,
      bio = case when p ? 'bio' then btrim(coalesce(p->>'bio', '')) else bio end,
      clinic_name = case when p ? 'clinic_name' then btrim(coalesce(p->>'clinic_name', '')) else clinic_name end,
      address = case when p ? 'address' then btrim(coalesce(p->>'address', '')) else address end,
      city = case when p ? 'city' then btrim(coalesce(p->>'city', '')) else city end,
      home_visit = case when p ? 'home_visit' then coalesce((p->>'home_visit')::boolean, false) else home_visit end,
      accepting = case when p ? 'accepting' then coalesce((p->>'accepting')::boolean, false) else accepting end
    where user_id = uid;
  end if;
  return get_me();
exception
  when check_violation then perform app_fail(400, 'Some details are too long or not valid. Please check and try again.'); return null;
  when invalid_text_representation then perform app_fail(400, 'Please enter numbers only in number fields.'); return null;
end $$;

-- ---------- doctors directory ----------
create or replace function public.list_doctors(p_lat float8 default null, p_lng float8 default null,
  p_radius float8 default 0, p_q text default '', p_specialty text default '') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid(); res jsonb; term text := lower(btrim(coalesce(p_q, '')));
begin
  select coalesce(jsonb_agg(x.j order by x.dist nulls last, x.nm), '[]'::jsonb) into res from (
    select _doctor_json(d, u.name, p_lat, p_lng) as j, u.name as nm, k.dist
    from doctor_profiles d
    join profiles u on u.id = d.user_id
    cross join lateral (select case when p_lat is null or p_lng is null or d.lat is null or d.lng is null then null
                                    else _km(p_lat, p_lng, d.lat, d.lng) end as dist) k
    where d.accepting and u.blocked_at is null
      and (coalesce(p_specialty, '') = '' or d.specialty = p_specialty)
      and (term = '' or position(term in lower(u.name || ' ' || d.specialty || ' ' || d.clinic_name || ' ' || d.city || ' ' || d.address)) > 0)
      and (coalesce(p_radius, 0) <= 0 or p_lat is null or p_lng is null or (k.dist is not null and k.dist <= p_radius))
    order by k.dist nulls last, u.name
    limit 100
  ) x;
  return res;
end $$;

create or replace function public.get_doctor(p_id uuid, p_lat float8 default null, p_lng float8 default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid(); d doctor_profiles; nm text;
begin
  select * into d from doctor_profiles where user_id = p_id;
  if not found then perform app_fail(404, 'Doctor not found.'); end if;
  select name into nm from profiles where id = p_id;
  return _doctor_json(d, nm, p_lat, p_lng) || jsonb_build_object('hours',
    (select coalesce(jsonb_agg(jsonb_build_object('weekday', weekday, 'start_time', start_time, 'end_time', end_time) order by weekday), '[]'::jsonb)
     from working_hours where doctor_id = p_id),
    'reviews_list', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
       select r.rating, r.comment, r.created_at, split_part(u.name, ' ', 1) as patient_name
       from reviews r join profiles u on u.id = r.patient_id where r.doctor_id = p_id
       order by r.created_at desc limit 20) x));
end $$;

create or replace function public.doctor_slots(p_doctor uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := _uid(); prof record; wh record; t int; s text; res jsonb := '[]'::jsonb;
  now_local timestamp := now() at time zone _tz();
  today date := (now() at time zone _tz())::date;
  now_min int := extract(hour from now_local)::int * 60 + extract(minute from now_local)::int;
begin
  select slot_minutes, accepting and _active(user_id) as accepting into prof from doctor_profiles where user_id = p_doctor;
  if not found then return res; end if;
  select start_time, end_time into wh from working_hours where doctor_id = p_doctor and weekday = extract(dow from p_date)::int;
  if not found then return res; end if;
  t := _min(wh.start_time);
  while t + prof.slot_minutes <= _min(wh.end_time) loop
    s := lpad((t / 60)::text, 2, '0') || ':' || lpad((t % 60)::text, 2, '0');
    res := res || jsonb_build_array(jsonb_build_object('time', s, 'available',
      prof.accepting and not (p_date < today or (p_date = today and t <= now_min))
      and not exists (select 1 from appointments a where a.doctor_id = p_doctor and a.date = p_date and a.time = s
                      and a.status in ('requested','confirmed'))));
    t := t + prof.slot_minutes;
  end loop;
  return res;
end $$;

-- ---------- doctor schedule ----------
create or replace function public.get_schedule() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid();
begin
  if _role(uid) <> 'doctor' then perform app_fail(403, 'Not available in this app.'); end if;
  return jsonb_build_object('slot_minutes', (select slot_minutes from doctor_profiles where user_id = uid),
    'hours', (select coalesce(jsonb_agg(jsonb_build_object('weekday', weekday, 'start_time', start_time, 'end_time', end_time) order by weekday), '[]'::jsonb)
              from working_hours where doctor_id = uid));
end $$;

create or replace function public.set_schedule(p_slot int, p_hours jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); h jsonb; wd int; st text; en text; seen int[] := '{}';
begin
  if _role(uid) <> 'doctor' then perform app_fail(403, 'Not available in this app.'); end if;
  if p_slot is null or p_slot < 10 or p_slot > 180 then perform app_fail(400, 'Slot length must be 10 to 180 minutes.'); end if;
  if jsonb_typeof(p_hours) <> 'array' then perform app_fail(400, 'Hours are required.'); end if;
  update doctor_profiles set slot_minutes = p_slot where user_id = uid;
  delete from working_hours where doctor_id = uid;
  for h in select * from jsonb_array_elements(p_hours) loop
    wd := (h->>'weekday')::int; st := h->>'start_time'; en := h->>'end_time';
    if wd is null or wd < 0 or wd > 6 or wd = any(seen) then perform app_fail(400, 'Each day can appear once.'); end if;
    if st !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or en !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then perform app_fail(400, 'Time is not valid.'); end if;
    if _min(en) - _min(st) < p_slot then perform app_fail(400, 'End time must be after start time (at least one slot).'); end if;
    seen := seen || wd;
    insert into working_hours (doctor_id, weekday, start_time, end_time) values (uid, wd, st, en);
  end loop;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- appointments ----------
create or replace function public._appt_json(p_id bigint, viewer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a appointments; pn text; pp text; dn text; d doctor_profiles; base jsonb; rv reviews; pr patient_reviews;
begin
  select * into a from appointments where id = p_id;
  if not found or (a.patient_id <> viewer and a.doctor_id <> viewer) then perform app_fail(404, 'Appointment not found.'); end if;
  select * into d from doctor_profiles where user_id = a.doctor_id;
  select * into rv from reviews where appointment_id = a.id;
  select * into pr from patient_reviews where appointment_id = a.id;
  base := jsonb_build_object('id', a.id, 'date', a.date, 'time', a.time, 'visit_type', a.visit_type, 'status', a.status,
    'reason', a.reason, 'doctor_note', a.doctor_note, 'created_at', a.created_at, 'updated_at', a.updated_at,
    'patient_id', a.patient_id, 'doctor_id', a.doctor_id,
    'fee', coalesce(nullif(a.fee, 0), d.fee, 0), 'pay_status', a.pay_status, 'pay_method', a.pay_method,
    'pay_ref', a.pay_ref, 'paid_at', a.paid_at, 'paid_amount', a.paid_amount, 'bill', a.bill,
    'visit_address', a.visit_address, 'visit_lat', a.visit_lat, 'visit_lng', a.visit_lng,
    'review', case when rv.rating is null then null else jsonb_build_object('rating', rv.rating, 'comment', rv.comment) end);
  if a.doctor_id = viewer then
    select name, phone into pn, pp from profiles where id = a.patient_id;
    return base || jsonb_build_object('patient_name', pn, 'patient_phone', pp,
      'commission', a.commission, 'commission_settled', a.commission_settled, 'patient_stars', _patient_stars(a.patient_id),
      'patient_review', case when pr.rating is null then null else jsonb_build_object('rating', pr.rating, 'comment', pr.comment) end);
  end if;
  select name into dn from profiles where id = a.doctor_id;
  return base || jsonb_build_object('doctor_name', dn, 'specialty', d.specialty, 'clinic_name', d.clinic_name,
    'address', d.address, 'city', d.city, 'lat', d.lat, 'lng', d.lng, 'upi_id', d.upi_id, 'upi_name', d.upi_name,
    'patient_review', case when pr.rating is null then null else jsonb_build_object('rating', pr.rating) end);  -- the comment is only for the doctor and owner
end $$;

create or replace function public.get_appointment(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin return _appt_json(p_id, _uid()); end $$;

create or replace function public.list_appointments(p_patient uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid(); r text := _role(uid);
begin
  return (select coalesce(jsonb_agg(_appt_json(x.id, uid) order by x.date desc, x.time desc), '[]'::jsonb) from (
    select id, date, time from appointments
    where (case when r = 'patient' then patient_id = uid else doctor_id = uid and (p_patient is null or patient_id = p_patient) end)
    order by date desc, time desc limit 300) x);
end $$;

drop function if exists public.book_appointment(uuid, date, text, text, text);
create or replace function public.book_appointment(p_doctor uuid, p_date date, p_time text,
  p_visit_type text default 'clinic', p_reason text default '',
  p_address text default '', p_lat float8 default null, p_lng float8 default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); doc record; slot jsonb; new_id bigint; price int; today date := (now() at time zone _tz())::date;
begin
  if _role(uid) <> 'patient' then perform app_fail(403, 'Only patients can book.'); end if;
  select home_visit, fee, home_fee into doc from doctor_profiles where user_id = p_doctor;
  if not found then perform app_fail(404, 'Doctor not found.'); end if;
  p_visit_type := coalesce(nullif(p_visit_type, ''), 'clinic');
  if p_visit_type not in ('clinic','home') then perform app_fail(400, 'Visit type is not valid.'); end if;
  if p_visit_type = 'home' and not doc.home_visit then perform app_fail(400, 'This doctor does not offer home visits.'); end if;
  p_address := btrim(coalesce(p_address, ''));
  if p_visit_type = 'home' then
    if char_length(p_address) < 8 then perform app_fail(400, 'Please write your full home address so the doctor can reach you.'); end if;
    if char_length(p_address) > 400 then perform app_fail(400, 'Address is too long (max 400).'); end if;
    if (p_lat is null) <> (p_lng is null) or abs(coalesce(p_lat, 0)) > 90 or abs(coalesce(p_lng, 0)) > 180 then perform app_fail(400, 'Invalid location.'); end if;
  else p_address := ''; p_lat := null; p_lng := null; end if;
  price := case when p_visit_type = 'home' and doc.home_fee > 0 then doc.home_fee else doc.fee end;
  if p_date > today + 60 then perform app_fail(400, 'You can book up to 60 days ahead.'); end if;
  if char_length(coalesce(p_reason, '')) > 500 then perform app_fail(400, 'Reason is too long (max 500).'); end if;
  select e into slot from jsonb_array_elements(doctor_slots(p_doctor, p_date)) e where e->>'time' = p_time;
  if slot is null or not (slot->>'available')::boolean then
    perform app_fail(409, 'This time is no longer available. Please pick another slot.');
  end if;
  begin
    insert into appointments (patient_id, doctor_id, date, time, visit_type, reason, fee, visit_address, visit_lat, visit_lng, commission)
      values (uid, p_doctor, p_date, p_time, p_visit_type, btrim(coalesce(p_reason, '')), price, p_address,
              round(p_lat::numeric, 6), round(p_lng::numeric, 6),
              least(price, (select commission from app_settings where id = 1))) returning id into new_id;
  exception when unique_violation then
    perform app_fail(409, 'This time was just booked. Please pick another slot.');
  end;
  return _appt_json(new_id, uid);
end $$;

create or replace function public.set_appointment_status(p_id bigint, p_status text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); a appointments; ok boolean;
begin
  select * into a from appointments where id = p_id for update;
  if not found or (a.patient_id <> uid and a.doctor_id <> uid) then perform app_fail(404, 'Appointment not found.'); end if;
  if a.patient_id = uid then
    ok := a.status in ('requested','confirmed') and p_status = 'cancelled';
  else
    ok := (a.status = 'requested' and p_status in ('confirmed','declined'))
       or (a.status = 'confirmed' and p_status in ('completed','cancelled'));
  end if;
  if not ok then perform app_fail(400, format('Cannot change a %s appointment to %s.', a.status, coalesce(p_status, 'that'))); end if;
  update appointments set status = p_status, updated_at = now(),
    doctor_note = case when a.doctor_id = uid and p_note is not null then left(btrim(p_note), 1000) else doctor_note end
  where id = p_id;
  return _appt_json(p_id, uid);
end $$;

-- ---------- messaging ----------
create or replace function public._my_conv(p_conv bigint, uid uuid) returns public.conversations
language plpgsql stable security definer set search_path = public as $$
declare c conversations;
begin
  select * into c from conversations where id = p_conv;
  if not found or (c.patient_id <> uid and c.doctor_id <> uid) then perform app_fail(404, 'Conversation not found.'); end if;
  return c;
end $$;

create or replace function public.open_conversation(p_other uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); r text := _role(uid); pid uuid; did uuid; cid bigint;
begin
  if r = 'patient' then
    if not exists (select 1 from doctor_profiles where user_id = p_other) then perform app_fail(404, 'Doctor not found.'); end if;
    pid := uid; did := p_other;
  else
    if not _has_relation(uid, p_other) then perform app_fail(403, 'You can message patients who booked or messaged you.'); end if;
    pid := p_other; did := uid;
  end if;
  insert into conversations (patient_id, doctor_id) values (pid, did) on conflict (patient_id, doctor_id) do nothing;
  select id into cid from conversations where patient_id = pid and doctor_id = did;
  return cid;
end $$;

create or replace function public.my_conversations() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid();
begin
  return (select coalesce(jsonb_agg(x order by x.last_at desc), '[]'::jsonb) from (
    select c.id, c.last_at, u.id as other_id, u.name as other_name,
      (select body from messages m where m.conversation_id = c.id order by m.id desc limit 1) as last_body,
      (select sender_id from messages m where m.conversation_id = c.id order by m.id desc limit 1) as last_sender,
      (select count(*) from messages m where m.conversation_id = c.id and m.sender_id <> uid and m.read_at is null) as unread
    from conversations c
    join profiles u on u.id = case when c.patient_id = uid then c.doctor_id else c.patient_id end
    where c.patient_id = uid or c.doctor_id = uid) x);
end $$;

create or replace function public.conversation_messages(p_conv bigint, p_after bigint default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid(); c conversations := _my_conv(p_conv, uid); other uuid; nm text;
begin
  other := case when c.patient_id = uid then c.doctor_id else c.patient_id end;
  select name into nm from profiles where id = other;
  return jsonb_build_object(
    'conversation', jsonb_build_object('id', c.id, 'other_id', other, 'other_name', nm),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'sender_id', sender_id, 'body', body,
                   'created_at', created_at, 'read_at', read_at) order by id), '[]'::jsonb)
                 from (select * from messages where conversation_id = c.id and id > coalesce(p_after, 0)
                       order by id desc limit 300) m));
end $$;

create or replace function public.send_message(p_conv bigint, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); c conversations := _my_conv(p_conv, uid); m messages; b text := btrim(coalesce(p_body, ''));
begin
  if char_length(b) < 1 then perform app_fail(400, 'Message is empty.'); end if;
  if char_length(b) > 2000 then perform app_fail(400, 'Message is too long (max 2000).'); end if;
  if not _active(case when c.patient_id = uid then c.doctor_id else c.patient_id end) then perform app_fail(400, 'This account is inactive now, so it cannot get messages.'); end if;
  insert into messages (conversation_id, sender_id, body) values (c.id, uid, b) returning * into m;
  update conversations set last_at = m.created_at where id = c.id;
  return jsonb_build_object('id', m.id, 'conversation_id', m.conversation_id, 'sender_id', m.sender_id,
    'body', m.body, 'created_at', m.created_at, 'read_at', m.read_at);
end $$;

create or replace function public.mark_read(p_conv bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); c conversations := _my_conv(p_conv, uid);
begin
  update messages set read_at = now() where conversation_id = c.id and sender_id <> uid and read_at is null;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- doctor: patients ----------
create or replace function public.my_patients() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid();
begin
  if _role(uid) <> 'doctor' then perform app_fail(403, 'Not available in this app.'); end if;
  return (select coalesce(jsonb_agg(x order by x.name), '[]'::jsonb) from (
    select u.id, u.name, u.phone, pp.age, pp.gender, pp.problem, pp.city,
      (select max(date) from appointments a where a.patient_id = u.id and a.doctor_id = uid) as last_visit,
      (select count(*) from appointments a where a.patient_id = u.id and a.doctor_id = uid and a.status = 'completed') as visits,
      (select round(avg(rating)::numeric, 1) from patient_reviews r where r.patient_id = u.id) as rating,
      (select count(*) from patient_reviews r where r.patient_id = u.id) as reviews
    from profiles u join patient_profiles pp on pp.user_id = u.id
    where u.id in (select patient_id from appointments where doctor_id = uid
                   union select patient_id from conversations where doctor_id = uid)) x);
end $$;

create or replace function public.patient_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid(); res jsonb;
begin
  if _role(uid) <> 'doctor' or not _has_relation(uid, p_id) then perform app_fail(404, 'Patient not found.'); end if;
  select jsonb_build_object('id', u.id, 'name', u.name, 'phone', u.phone, 'email', u.email, 'age', pp.age,
    'gender', pp.gender, 'problem', pp.problem, 'city', pp.city) || _patient_stars(u.id) into res
  from profiles u join patient_profiles pp on pp.user_id = u.id where u.id = p_id;
  if res is null then perform app_fail(404, 'Patient not found.'); end if;
  return res;
end $$;

-- ---------- exercises ----------
create or replace function public._ex_json(e public.exercises) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', e.id, 'doctor_id', e.doctor_id, 'patient_id', e.patient_id, 'title', e.title,
    'instructions', e.instructions, 'sets_reps', e.sets_reps, 'active', e.active, 'created_at', e.created_at, 'video_path', e.video_path, 'video_url', e.video_url,
    'doctor_name', (select name from profiles where id = e.doctor_id),
    'patient_name', (select name from profiles where id = e.patient_id),
    'done_today', exists (select 1 from exercise_logs l where l.exercise_id = e.id and l.date = (now() at time zone _tz())::date),
    'done_last7', (select count(*) from exercise_logs l where l.exercise_id = e.id and l.date >= (now() at time zone _tz())::date - 6)) $$;

create or replace function public.list_exercises(p_patient uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid(); r text := _role(uid);
begin
  return (select coalesce(jsonb_agg(_ex_json(e) order by e.id desc), '[]'::jsonb) from exercises e
          where e.active and (case when r = 'patient' then e.patient_id = uid else e.doctor_id = uid and e.patient_id = p_patient end));
end $$;

drop function if exists public.add_exercise(uuid, text, text, text);
create or replace function public.add_exercise(p_patient uuid, p_title text, p_instructions text default '', p_sets_reps text default '',
  p_video_path text default '', p_video_url text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); e exercises;
begin
  if _role(uid) <> 'doctor' or not _has_relation(uid, p_patient) then perform app_fail(403, 'You can assign exercises only to your patients.'); end if;
  if char_length(btrim(coalesce(p_title, ''))) < 2 then perform app_fail(400, 'Exercise name is required.'); end if;
  p_video_url := btrim(coalesce(p_video_url, '')); p_video_path := coalesce(p_video_path, '');
  if p_video_url <> '' and (char_length(p_video_url) > 300 or p_video_url !~ '^https://[^[:space:]<>"'']+$') then perform app_fail(400, 'Video link is not valid.'); end if;
  if p_video_path <> '' and p_video_path !~ ('^' || uid::text || '/[a-z0-9-]{8,60}[.](mp4|webm|mov)$') then perform app_fail(400, 'Video is not valid.'); end if;
  insert into exercises (doctor_id, patient_id, title, instructions, sets_reps, video_path, video_url)
    values (uid, p_patient, left(btrim(p_title), 120), left(btrim(coalesce(p_instructions, '')), 1000), left(btrim(coalesce(p_sets_reps, '')), 120), p_video_path, p_video_url)
    returning * into e;
  return _ex_json(e);
end $$;

create or replace function public.remove_exercise(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); vp text;
begin
  update exercises set active = false where id = p_id and doctor_id = uid returning video_path into vp;
  if not found then perform app_fail(404, 'Exercise not found.'); end if;
  return jsonb_build_object('ok', true, 'video_path', vp);
end $$;

create or replace function public.set_exercise_done(p_id bigint, p_done boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); e exercises; today date := (now() at time zone _tz())::date;
begin
  select * into e from exercises where id = p_id and patient_id = uid and active;
  if not found then perform app_fail(404, 'Exercise not found.'); end if;
  if p_done then insert into exercise_logs (exercise_id, date) values (e.id, today) on conflict do nothing;
  else delete from exercise_logs where exercise_id = e.id and date = today; end if;
  return _ex_json(e);
end $$;

-- ---------- dashboard numbers ----------
create or replace function public.summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid(); r text := _role(uid); today date := (now() at time zone _tz())::date; unread int;
begin
  select count(*) into unread from messages m join conversations c on c.id = m.conversation_id
    where (c.patient_id = uid or c.doctor_id = uid) and m.sender_id <> uid and m.read_at is null;
  if r = 'doctor' then
    return jsonb_build_object('unread', unread,
      'pending', (select count(*) from appointments where doctor_id = uid and status = 'requested' and date >= today),
      'today', (select count(*) from appointments where doctor_id = uid and status = 'confirmed' and date = today),
      'patients', (select count(*) from (select patient_id from appointments where doctor_id = uid
                                         union select patient_id from conversations where doctor_id = uid) s),
      'payments_waiting', (select count(*) from appointments where doctor_id = uid and pay_status = 'claimed'),
      'commission_due', (select coalesce(sum(commission), 0) from appointments
                         where doctor_id = uid and pay_status = 'paid' and not commission_settled),
      'commission_per_visit', (select commission from app_settings where id = 1));
  end if;
  return jsonb_build_object('unread', unread,
    'upcoming', (select count(*) from appointments where patient_id = uid and status in ('requested','confirmed') and date >= today),
    'exercises_left', (select count(*) from exercises e where e.patient_id = uid and e.active
                       and not exists (select 1 from exercise_logs l where l.exercise_id = e.id and l.date = today)));
end $$;

-- ---------- payments (UPI goes straight to the doctor; the doctor confirms) ----------
create or replace function public.claim_payment(p_id bigint, p_ref text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); a appointments;
begin
  select * into a from appointments where id = p_id for update;
  if not found or a.patient_id <> uid then perform app_fail(404, 'Appointment not found.'); end if;
  if a.status not in ('confirmed','completed') then perform app_fail(400, 'You can pay after the doctor confirms the appointment.'); end if;
  if a.pay_status = 'paid' then perform app_fail(400, 'This visit is already paid.'); end if;
  if char_length(btrim(coalesce(p_ref, ''))) > 40 then perform app_fail(400, 'Transaction ID is too long (max 40).'); end if;
  update appointments set pay_status = 'claimed', pay_method = 'upi', pay_ref = btrim(coalesce(p_ref, '')), updated_at = now()
  where id = p_id;
  return _appt_json(p_id, uid);
end $$;

create or replace function public.confirm_payment(p_id bigint, p_received boolean, p_method text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); a appointments; m text;
begin
  select * into a from appointments where id = p_id for update;
  if not found or a.doctor_id <> uid then perform app_fail(404, 'Appointment not found.'); end if;
  if a.status = 'declined' then perform app_fail(400, 'This appointment was declined.'); end if;
  if p_received then
    m := coalesce(nullif(p_method, ''), nullif(a.pay_method, ''), 'cash');
    if m not in ('upi','cash') then perform app_fail(400, 'Payment method is not valid.'); end if;
    update appointments set pay_status = 'paid', pay_method = m, paid_at = now(), paid_amount = fee, updated_at = now() where id = p_id;
  else
    -- a claim that did not arrive keeps any earlier part payment; undoing a received payment clears it
    update appointments set pay_status = 'unpaid', pay_method = '', pay_ref = '', updated_at = now(),
      paid_amount = case when a.pay_status = 'paid' then 0 else paid_amount end,
      paid_at = case when a.pay_status = 'paid' or paid_amount = 0 then null else paid_at end where id = p_id;
  end if;
  return _appt_json(p_id, uid);
end $$;

-- ---------- ratings ----------
-- The doctor makes (or corrects) the bill. The total becomes the amount to pay; anything already paid is kept.
create or replace function public.save_bill(p_id bigint, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); a appointments; d doctor_profiles; items jsonb; total bigint; bill_no text;
begin
  select * into a from appointments where id = p_id for update;
  if not found or a.doctor_id <> uid then perform app_fail(404, 'Appointment not found.'); end if;
  if a.status not in ('confirmed','completed') then perform app_fail(400, 'Accept the booking first, then make the bill.'); end if;
  if a.pay_status = 'claimed' then perform app_fail(400, 'First check the payment the patient sent, then change the bill.'); end if;
  items := _clean_items(p_items, true);
  select coalesce(sum((x->>'price')::bigint * (x->>'qty')::int), 0) into total from jsonb_array_elements(items) x;
  if total < 1 or total > 1000000 then perform app_fail(400, 'Bill total must be 1 to 1000000.'); end if;
  if total < a.paid_amount then perform app_fail(400, 'Total cannot be less than the amount already paid.'); end if;
  select * into d from doctor_profiles where user_id = uid;
  bill_no := coalesce(a.bill->>'no', 'PC-' || lpad(nextval('bill_no_seq')::text, 5, '0'));
  update appointments set fee = total::int, updated_at = now(),
    pay_status = case when a.paid_amount > 0 and a.paid_amount = total then 'paid' else 'unpaid' end,
    bill = jsonb_build_object('no', bill_no, 'items', items, 'total', total, 'made_at', now(),
      'clinic_name', d.clinic_name, 'clinic_address', concat_ws(', ', nullif(d.address, ''), nullif(d.city, '')),
      'doctor_name', (select name from profiles where id = uid), 'doctor_phone', (select phone from profiles where id = uid),
      'qualification', d.qualification, 'specialty', d.specialty,
      'patient_name', (select name from profiles where id = a.patient_id), 'patient_phone', (select phone from profiles where id = a.patient_id))
  where id = p_id;
  return _appt_json(p_id, uid);
end $$;

create or replace function public.rate_appointment(p_id bigint, p_rating int, p_comment text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); a appointments;
begin
  select * into a from appointments where id = p_id;
  if not found or a.patient_id <> uid then perform app_fail(404, 'Appointment not found.'); end if;
  if a.status <> 'completed' then perform app_fail(400, 'You can rate a visit after it is completed.'); end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then perform app_fail(400, 'Rating must be 1 to 5 stars.'); end if;
  if char_length(btrim(coalesce(p_comment, ''))) > 500 then perform app_fail(400, 'Comment is too long (max 500).'); end if;
  insert into reviews (appointment_id, doctor_id, patient_id, rating, comment)
    values (a.id, a.doctor_id, uid, p_rating, btrim(coalesce(p_comment, '')))
    on conflict (appointment_id) do update set rating = excluded.rating, comment = excluded.comment;
  update appointments set updated_at = now() where id = a.id;  -- tells both apps to refresh
  return _appt_json(p_id, uid);
end $$;

create or replace function public.rate_patient(p_id bigint, p_rating int, p_comment text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); a appointments;
begin
  select * into a from appointments where id = p_id;
  if not found or a.doctor_id <> uid then perform app_fail(404, 'Appointment not found.'); end if;
  if a.status <> 'completed' then perform app_fail(400, 'You can rate a patient after the visit is completed.'); end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then perform app_fail(400, 'Rating must be 1 to 5 stars.'); end if;
  if char_length(btrim(coalesce(p_comment, ''))) > 500 then perform app_fail(400, 'Comment is too long (max 500).'); end if;
  insert into patient_reviews (appointment_id, doctor_id, patient_id, rating, comment)
    values (a.id, uid, a.patient_id, p_rating, btrim(coalesce(p_comment, '')))
    on conflict (appointment_id) do update set rating = excluded.rating, comment = excluded.comment;
  update appointments set updated_at = now() where id = a.id;
  return _appt_json(p_id, uid);
end $$;

-- ---------- voice / video call setup ----------
create or replace function public.send_signal(p_conv bigint, p_kind text, p_data jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid(); c conversations := _my_conv(p_conv, uid); other uuid; nm text;
begin
  if p_kind not in ('offer','answer','ice','end','decline','busy') then perform app_fail(400, 'Signal is not valid.'); end if;
  if pg_column_size(p_data) > 20000 then perform app_fail(413, 'Signal too large.'); end if;
  other := case when c.patient_id = uid then c.doctor_id else c.patient_id end;
  if p_kind = 'offer' and not _active(other) then perform app_fail(400, 'This account is inactive now, so it cannot get calls.'); end if;
  select name into nm from profiles where id = uid;
  delete from call_signals where created_at < now() - interval '2 minutes';
  insert into call_signals (conversation_id, sender_id, sender_name, recipient_id, kind, data)
    values (c.id, uid, nm, other, p_kind, p_data);
  return jsonb_build_object('ok', true);
end $$;

-- The call that is ringing for me right now (used when the app is opened from an alert).
create or replace function public.pending_call() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid(); o call_signals;
begin
  select * into o from call_signals s where s.recipient_id = uid and s.kind = 'offer' and s.created_at > now() - interval '60 seconds'
    and not exists (select 1 from call_signals x where x.conversation_id = s.conversation_id and x.id > s.id
                    and x.kind in ('answer','end','decline','busy'))
    order by s.id desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('conversation_id', o.conversation_id, 'from', o.sender_id, 'from_name', o.sender_name, 'data', o.data,
    'age', extract(epoch from now() - o.created_at)::int,
    'ice', (select coalesce(jsonb_agg(x.data order by x.id), '[]'::jsonb) from call_signals x
            where x.conversation_id = o.conversation_id and x.sender_id = o.sender_id and x.kind = 'ice' and x.id > o.id));
end $$;

-- Remember this phone/browser so calls can ring on it. Only real browser alert services are accepted.
create or replace function public.save_push(p_endpoint text, p_p256dh text, p_auth text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid();
begin
  if p_endpoint is null or char_length(p_endpoint) > 1000 or char_length(p_p256dh) > 200 or char_length(p_auth) > 100
     or p_endpoint !~ '^https://(fcm[.]googleapis[.]com|([a-z0-9-]+[.])+push[.]services[.]mozilla[.]com|([a-z0-9-]+[.])*push[.]apple[.]com|([a-z0-9-]+[.])+notify[.]windows[.]com)/' then
    perform app_fail(400, 'This browser cannot receive alerts.');
  end if;
  insert into push_subs (endpoint, user_id, p256dh, auth) values (p_endpoint, uid, p_p256dh, p_auth)
    on conflict (endpoint) do update set user_id = uid, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  delete from push_subs where user_id = uid
    and endpoint not in (select s.endpoint from push_subs s where s.user_id = uid order by s.created_at desc limit 5);
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.delete_push(p_endpoint text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := _uid();
begin
  delete from push_subs where endpoint = p_endpoint and user_id = uid;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- exercise videos (private storage: only the doctor and that patient can watch) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('exercise-videos', 'exercise-videos', false, 47185920, array['video/mp4','video/webm','video/quicktime'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create or replace function public.can_add_video(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select is_active() and split_part(p_name, '/', 1) = auth.uid()::text
    and exists (select 1 from profiles where id = auth.uid() and role = 'doctor') $$;
create or replace function public.can_see_video(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select is_active() and (split_part(p_name, '/', 1) = auth.uid()::text
    or exists (select 1 from exercises e where e.video_path = p_name and e.active and e.patient_id = auth.uid())) $$;
drop policy if exists exercise_video_add on storage.objects;
create policy exercise_video_add on storage.objects for insert to authenticated
  with check (bucket_id = 'exercise-videos' and public.can_add_video(name));
drop policy if exists exercise_video_see on storage.objects;
create policy exercise_video_see on storage.objects for select to authenticated
  using (bucket_id = 'exercise-videos' and public.can_see_video(name));
drop policy if exists exercise_video_delete on storage.objects;
create policy exercise_video_delete on storage.objects for delete to authenticated
  using (bucket_id = 'exercise-videos' and public.can_add_video(name));

-- ---------- owner (admin) panel ----------
create or replace function public._admin() returns uuid language plpgsql stable security definer set search_path = public as $$
declare uid uuid := _uid();
begin
  if _role(uid) <> 'admin' then perform app_fail(403, 'Only the app owner can open this.'); end if;
  return uid;
end $$;

create or replace function public.admin_exists() returns boolean
language sql stable security definer set search_path = public as $$ select exists (select 1 from profiles where role = 'admin') $$;

create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  aid uuid := _admin(); today date := (now() at time zone _tz())::date;
  month_start date := date_trunc('month', (now() at time zone _tz()))::date;
begin
  return jsonb_build_object(
    'doctors', (select count(*) from profiles where role = 'doctor'),
    'doctors_online', (select count(*) from doctor_profiles where accepting and _active(user_id)),
    'doctors_incomplete', (select count(*) from doctor_profiles where lat is null or clinic_name = ''),
    'doctors_no_upi', (select count(*) from doctor_profiles where upi_id = ''),
    'patients', (select count(*) from profiles where role = 'patient'),
    'new_patients_7d', (select count(*) from profiles where role = 'patient' and created_at > now() - interval '7 days'),
    'new_doctors_7d', (select count(*) from profiles where role = 'doctor' and created_at > now() - interval '7 days'),
    'appointments', (select count(*) from appointments),
    'by_status', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select status, count(*) n from appointments group by status) s),
    'today_visits', (select count(*) from appointments where date = today and status in ('confirmed','completed')),
    'booked_today', (select count(*) from appointments where (created_at at time zone _tz())::date = today),
    'upcoming', (select count(*) from appointments where status in ('requested','confirmed') and date >= today),
    'waiting_doctor', (select count(*) from appointments where status = 'requested' and date >= today),
    'stale_requests', (select count(*) from appointments where status = 'requested' and created_at < now() - interval '1 day' and date >= today),
    'revenue_total', (select coalesce(sum(paid_amount), 0) from appointments),
    'revenue_month', (select coalesce(sum(paid_amount), 0) from appointments where (paid_at at time zone _tz())::date >= month_start),
    'revenue_today', (select coalesce(sum(paid_amount), 0) from appointments where (paid_at at time zone _tz())::date = today),
    'payments_waiting', (select count(*) from appointments where pay_status = 'claimed'),
    'payments_stuck', (select count(*) from appointments where pay_status = 'claimed' and updated_at < now() - interval '2 days'),
    'unpaid_completed', (select count(*) from appointments where status = 'completed' and pay_status = 'unpaid'),
    'unpaid_amount', (select coalesce(sum(fee - paid_amount), 0) from appointments where status = 'completed' and pay_status = 'unpaid'),
    'commission_per_visit', (select commission from app_settings where id = 1),
    'commission_due', (select coalesce(sum(commission), 0) from appointments where pay_status = 'paid' and not commission_settled),
    'commission_received', (select coalesce(sum(commission), 0) from appointments where commission_settled),
    'messages_today', (select count(*) from messages where (created_at at time zone _tz())::date = today),
    'conversations', (select count(*) from conversations),
    'reviews', (select count(*) from reviews),
    'rating_avg', (select round(avg(rating)::numeric, 1) from reviews),
    'last_14_days', (select jsonb_agg(jsonb_build_object('date', d,
        'booked', (select count(*) from appointments a where (a.created_at at time zone _tz())::date = d),
        'completed', (select count(*) from appointments a where a.date = d and a.status = 'completed'),
        'revenue', (select coalesce(sum(paid_amount), 0) from appointments a where (a.paid_at at time zone _tz())::date = d))
        order by d) from generate_series(today - 13, today, interval '1 day') g(d0) cross join lateral (select g.d0::date d) x));
end $$;

create or replace function public.admin_doctors() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare aid uuid := _admin();
begin
  return (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
    select u.id, u.name, u.phone, u.email, u.created_at, d.specialty, d.clinic_name, d.city, d.fee, d.home_fee, d.accepting, u.blocked_at is null as active,
      d.home_visit, d.upi_id <> '' as has_upi, d.lat is not null as has_location,
      (select count(*) from appointments a where a.doctor_id = u.id and a.status in ('requested','confirmed') and a.date >= (now() at time zone _tz())::date) as upcoming,
      (select count(distinct patient_id) from appointments a where a.doctor_id = u.id) as patients,
      (select count(*) from appointments a where a.doctor_id = u.id) as bookings,
      (select count(*) from appointments a where a.doctor_id = u.id and a.status = 'completed') as completed,
      (select count(*) from appointments a where a.doctor_id = u.id and a.status = 'requested' and a.date >= (now() at time zone _tz())::date) as waiting,
      (select count(*) from appointments a where a.doctor_id = u.id and a.status in ('declined','cancelled')) as cancelled,
      (select coalesce(sum(paid_amount), 0) from appointments a where a.doctor_id = u.id) as revenue,
      (select coalesce(sum(commission), 0) from appointments a where a.doctor_id = u.id and a.pay_status = 'paid' and not a.commission_settled) as commission_due,
      (select round(avg(rating)::numeric, 1) from reviews r where r.doctor_id = u.id) as rating,
      (select count(*) from reviews r where r.doctor_id = u.id) as reviews
    from profiles u join doctor_profiles d on d.user_id = u.id) x);
end $$;

create or replace function public.admin_patients() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare aid uuid := _admin();
begin
  return (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
    select u.id, u.name, u.phone, u.email, u.created_at, p.age, p.gender, p.problem, p.city, u.blocked_at is null as active,
      (select count(*) from appointments a where a.patient_id = u.id and a.status in ('requested','confirmed') and a.date >= (now() at time zone _tz())::date) as upcoming,
      (select round(avg(rating)::numeric, 1) from patient_reviews r where r.patient_id = u.id) as rating,
      (select count(*) from patient_reviews r where r.patient_id = u.id) as reviews,
      (select count(*) from appointments a where a.patient_id = u.id) as bookings,
      (select count(*) from appointments a where a.patient_id = u.id and a.status = 'completed') as completed,
      (select max(date) from appointments a where a.patient_id = u.id) as last_visit,
      (select coalesce(sum(paid_amount), 0) from appointments a where a.patient_id = u.id) as paid
    from profiles u join patient_profiles p on p.user_id = u.id) x);
end $$;

create or replace function public.admin_appointments(p_status text default '', p_doctor uuid default null,
  p_patient uuid default null, p_pay text default '', p_limit int default 300) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare aid uuid := _admin();
begin
  return (select coalesce(jsonb_agg(x order by x.date desc, x.time desc), '[]'::jsonb) from (
    select a.id, a.date, a.time, a.status, a.visit_type, a.reason, a.doctor_note, a.fee, a.paid_amount, a.bill, a.visit_address, a.visit_lat, a.visit_lng, a.pay_status, a.pay_method,
      a.pay_ref, a.paid_at, a.commission, a.commission_settled, a.created_at, a.updated_at,
      a.doctor_id, du.name as doctor_name, du.phone as doctor_phone, d.clinic_name, d.city,
      a.patient_id, pu.name as patient_name, pu.phone as patient_phone,
      (select rating from reviews r where r.appointment_id = a.id) as rating,
      (select rating from patient_reviews r where r.appointment_id = a.id) as patient_rating
    from appointments a join profiles du on du.id = a.doctor_id join profiles pu on pu.id = a.patient_id
    join doctor_profiles d on d.user_id = a.doctor_id
    where (coalesce(p_status, '') = '' or a.status = p_status)
      and (coalesce(p_pay, '') = '' or a.pay_status = p_pay)
      and (p_doctor is null or a.doctor_id = p_doctor)
      and (p_patient is null or a.patient_id = p_patient)
    order by a.date desc, a.time desc
    limit least(greatest(coalesce(p_limit, 300), 1), 1000)) x);
end $$;

create or replace function public.admin_set_doctor(p_id uuid, p_accepting boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid := _admin();
begin
  update doctor_profiles set accepting = coalesce(p_accepting, false) where user_id = p_id;
  if not found then perform app_fail(404, 'Doctor not found.'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- Inactive: cannot log in or use the app, and doctors are hidden from patients. Nothing is deleted.
create or replace function public.admin_set_active(p_id uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid := _admin();
begin
  if p_active is null then perform app_fail(400, 'Status is not valid.'); end if;
  update profiles set blocked_at = case when p_active then null else coalesce(blocked_at, now()) end
    where id = p_id and role in ('patient','doctor');
  if not found then perform app_fail(404, 'Account not found.'); end if;
  if not p_active then delete from push_subs where user_id = p_id; end if;  -- their phone stops getting alerts
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_set_payment(p_id bigint, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid := _admin();
begin
  if p_status not in ('unpaid','paid') then perform app_fail(400, 'Payment status is not valid.'); end if;
  update appointments set pay_status = p_status, paid_amount = case when p_status = 'paid' then fee else 0 end,
    pay_method = case when p_status = 'paid' then coalesce(nullif(pay_method, ''), 'upi') else '' end,
    paid_at = case when p_status = 'paid' then coalesce(paid_at, now()) else null end,
    pay_ref = case when p_status = 'paid' then pay_ref else '' end, updated_at = now()
  where id = p_id;
  if not found then perform app_fail(404, 'Appointment not found.'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_set_appointment(p_id bigint, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid := _admin();
begin
  if p_status not in ('cancelled','completed','confirmed','declined') then perform app_fail(400, 'Status is not valid.'); end if;
  update appointments set status = p_status, updated_at = now() where id = p_id;
  if not found then perform app_fail(404, 'Appointment not found.'); end if;
  return jsonb_build_object('ok', true);
exception when unique_violation then perform app_fail(409, 'That time slot is already taken by another booking.'); return null;
end $$;

create or replace function public.admin_set_commission(p_amount int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid := _admin();
begin
  if p_amount is null or p_amount < 0 or p_amount > 100000 then perform app_fail(400, 'Commission must be 0 to 100000.'); end if;
  update app_settings set commission = p_amount, updated_at = now() where id = 1;
  return jsonb_build_object('commission', p_amount);
end $$;

create or replace function public.admin_settle_commission(p_doctor uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare aid uuid := _admin(); total int;
begin
  select coalesce(sum(commission), 0) into total from appointments
    where doctor_id = p_doctor and pay_status = 'paid' and not commission_settled;
  update appointments set commission_settled = true where doctor_id = p_doctor and pay_status = 'paid' and not commission_settled;
  return jsonb_build_object('settled', total);
end $$;

-- Internal helpers are not callable from the apps.
revoke execute on function public.app_fail(int, text), public._active(uuid), public._patient_stars(uuid), public._role(uuid), public._has_relation(uuid, uuid),
  public._appt_json(bigint, uuid), public._my_conv(bigint, uuid), public._ex_json(public.exercises),
  public._doctor_json(public.doctor_profiles, text, float8, float8),
  public.handle_new_user(), public._clean_items(jsonb, boolean) from public, anon, authenticated;

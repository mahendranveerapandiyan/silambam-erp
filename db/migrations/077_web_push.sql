-- Web push: phone / browser notifications for the bell notifications.
create table if not exists push_config (
  id          int primary key default 1 check (id = 1),
  public_key  text not null,
  private_key text not null,
  created_at  timestamptz not null default now()
);
create table if not exists push_subscription (
  id          bigint primary key default nextval('erp_id_seq'),
  user_id     bigint not null references user_account(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now(),
  last_sent_at timestamptz,
  failures    int not null default 0
);
create index if not exists push_subscription_user_idx on push_subscription(user_id);
-- each bell notification is pushed once (after it is saved)
alter table notification add column if not exists pushed_at timestamptz;
update notification set pushed_at = now() where pushed_at is null;
create index if not exists notification_unpushed_idx on notification(created_at) where pushed_at is null;

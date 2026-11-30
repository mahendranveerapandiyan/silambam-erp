-- Digital signature printed on fee receipts: kept per class or per branch.
-- A receipt uses the student's class signature, else the branch signature.
create table if not exists receipt_signature (
  id            bigint primary key default nextval('erp_id_seq'),
  enterprise_id bigint not null references enterprise(id),
  branch_id     bigint references branch(id) on delete cascade,
  class_id      bigint references class(id) on delete cascade,
  signer_name   text not null,
  signer_title  text,
  mime          text not null,
  data          bytea not null,
  created_by text, creation_date timestamptz not null default now(),
  last_updated_by text, last_update_date timestamptz not null default now(),
  check ((branch_id is null) <> (class_id is null))
);
create unique index if not exists receipt_signature_branch_u on receipt_signature (branch_id) where branch_id is not null;
create unique index if not exists receipt_signature_class_u on receipt_signature (class_id) where class_id is not null;

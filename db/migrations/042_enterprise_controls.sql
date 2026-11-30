-- Enterprise controls: do class incharges manage fees, and may staff admit students.
alter table enterprise add column if not exists incharge_fees_flag text not null default 'Y';
alter table enterprise add column if not exists staff_admission_flag text not null default 'Y';

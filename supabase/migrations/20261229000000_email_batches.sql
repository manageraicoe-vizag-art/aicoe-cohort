-- An email to many students is sent in the background. Every email of one send carries the same batch id, and is
-- logged as soon as it has gone out, so the admin page can show how far the send is.
alter table public.email_log add column batch_id uuid;
create index email_log_batch on public.email_log (batch_id) where batch_id is not null;

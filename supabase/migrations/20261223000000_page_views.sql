-- How many people view a cohort's page (cohort.html?c=<id>). The page sends the page name and a random id the
-- browser keeps (localStorage), nothing about the person. One row per page, visitor and day (India time), so
-- the admin page can show both views and distinct visitors. Nobody reads or writes the table directly: the page
-- calls count_view, staff call page_view_stats.
create table public.page_views (
  day date not null,
  page text not null check (page ~ '^[a-z0-9:-]{1,60}$'),
  visitor uuid not null,
  views int not null default 1,
  primary key (page, day, visitor)
);
alter table public.page_views enable row level security;
revoke all on public.page_views from anon, authenticated;

create function public.count_view(p_page text, p_visitor uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.page_views (day, page, visitor)
  values ((now() at time zone 'Asia/Kolkata')::date, p_page, p_visitor)
  -- a reload counts as a view; the cap keeps one browser from running the number up
  on conflict (page, day, visitor) do update set views = least(page_views.views + 1, 50)
$$;
revoke execute on function public.count_view(text, uuid) from public;
grant execute on function public.count_view(text, uuid) to anon, authenticated;

-- Totals and the last 14 days for one page; staff only (admins and coordinators).
create function public.page_view_stats(p_page text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not (public.is_admin() or public.staff_college() is not null) then
    raise exception 'staff only' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'views', (select coalesce(sum(views), 0) from page_views where page = p_page),
    'visitors', (select count(distinct visitor) from page_views where page = p_page),
    'today_views', (select coalesce(sum(views), 0) from page_views where page = p_page and day = today),
    'today_visitors', (select count(*) from page_views where page = p_page and day = today),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'views', v, 'visitors', n) order by d desc)
      from (select day d, sum(views) v, count(*) n from page_views
            where page = p_page and day > today - 14 group by day) x), '[]'::jsonb));
end $$;
revoke execute on function public.page_view_stats(text) from public;
grant execute on function public.page_view_stats(text) to authenticated;

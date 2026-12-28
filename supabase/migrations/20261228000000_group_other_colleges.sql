-- Admins group the students who typed their college under "Other": they move to a college on the list,
-- or to a new one that is added to the list with the name given.

-- The same college typed two ways ("ADITYA UNIVERSITY", "Aditya university.") has the same key. web/js/colleges.js does the same.
create function public.college_key(p_name text) returns text language sql immutable set search_path = public as $$
  select coalesce(nullif(regexp_replace(replace(lower(p_name), '&', 'and'), '[^[:alnum:]]+', '', 'g'), ''), lower(btrim(p_name)))
$$;

-- Give either p_college (an id on the list) or p_name (used if it is already on the list, else added).
-- Returns {college, name, created, moved: [{reference, typed}], skipped: [{reference, name, reason}]}.
-- Students who can't move stay under Other. If nobody can move, nothing changes.
create function public.app_group_other(p_students uuid[], p_college text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  col public.colleges; st record; base text; cid text; i int := 1; made boolean := false;
  moved jsonb := '[]'; skipped jsonb := '[]'; ids uuid[] := '{}'; drafts uuid[] := '{}';
begin
  if coalesce(p_college, '') <> '' then
    select * into col from colleges where id = p_college;
    if col.id is null then raise exception 'That college is not on the list.'; end if;
  else
    if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'Enter the name of the college.'; end if;
    lock table colleges in share row exclusive mode; -- two admins can't add the same college at once
    select * into col from colleges where college_key(name) = college_key(p_name) order by active desc, created_at limit 1;
    if col.id is null then
      -- the short id comes from the name, cut at a word: "Aditya University" -> aditya-university
      base := btrim(regexp_replace(lower(p_name), '[^a-z0-9]+', '-', 'g'), '-');
      if length(base) > 26 then base := regexp_replace(left(base, 27), '-[^-]*$', ''); end if;
      base := btrim(left(base, 26), '-');
      if length(base) < 2 then base := 'college'; end if;
      cid := base;
      while exists (select 1 from colleges where id = cid) loop i := i + 1; cid := base || '-' || i; end loop;
      insert into colleges (id, name) values (cid, btrim(p_name)) returning * into col;
      made := true;
    end if;
  end if;
  if col.id = 'other' then raise exception 'Choose a college other than "Other".'; end if;

  for st in
    select s.id, s.reference, s.name, s.college_other, s.team_id, t.status as team_status
    from students s left join teams t on t.id = s.team_id
    where s.id = any (p_students) and s.college_id = 'other'
    order by s.created_at, s.id for update of s
  loop
    if st.team_status = 'published' then
      skipped := skipped || jsonb_build_object('reference', st.reference, 'name', st.name, 'reason', 'already in a published team');
      continue;
    end if;
    begin
      update students set college_id = col.id, college_other = null, team_id = null, team_role = null where id = st.id;
      moved := moved || jsonb_build_object('reference', st.reference, 'typed', st.college_other);
      ids := ids || st.id;
      if st.team_id is not null then drafts := drafts || st.team_id; end if;
    exception when unique_violation then
      skipped := skipped || jsonb_build_object('reference', st.reference, 'name', st.name, 'reason', 'this student ID is already registered at ' || col.name);
    end;
  end loop;

  if cardinality(ids) = 0 then
    if jsonb_array_length(skipped) = 0 then raise exception 'These students are no longer under Other. Reload the page.'; end if;
    raise exception 'No student could be moved: %.', (select string_agg(x ->> 'reference' || ' ' || (x ->> 'reason'), '; ') from jsonb_array_elements(skipped) x);
  end if;

  -- draft teams under Other lose the students who moved; a draft with nobody left goes
  update teams set leader_id = null where id = any (drafts) and leader_id = any (ids);
  delete from teams t where t.id = any (drafts) and t.status = 'draft' and not exists (select 1 from students s where s.team_id = t.id);
  -- the college's coordinator sees the emails these students were sent
  update email_log set college_id = col.id where student_id = any (ids) and college_id = 'other';

  return jsonb_build_object('college', col.id, 'name', col.name, 'created', made, 'moved', moved, 'skipped', skipped);
end $$;
revoke all on function public.app_group_other(uuid[], text, text) from public, anon, authenticated;
grant execute on function public.app_group_other(uuid[], text, text) to service_role;

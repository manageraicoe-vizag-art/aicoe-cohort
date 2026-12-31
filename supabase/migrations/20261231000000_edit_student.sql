-- An admin corrects a student's details. p_set holds only the fields to change (checked by the staff function).
-- A student who moves to another college leaves their draft team, since a team is formed within one college;
-- once the team is published the college can't change.
create function public.app_edit_student(p_student uuid, p_set jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare st public.students; team_status text; moves boolean;
begin
  select * into st from students where id = p_student for update;
  if st.id is null then raise exception 'Student not found.'; end if;
  moves := p_set ? 'college_id' and p_set ->> 'college_id' <> st.college_id;
  if moves and st.team_id is not null then
    select status into team_status from teams where id = st.team_id for update;
    if team_status = 'published' then raise exception 'This student is in a published team, so their college can''t change.'; end if;
  end if;

  update students set
    name = coalesce(p_set ->> 'name', name),
    college_id = coalesce(p_set ->> 'college_id', college_id),
    college_other = case when p_set ? 'college_other' then p_set ->> 'college_other' else college_other end,
    student_id = coalesce(p_set ->> 'student_id', student_id),
    email = coalesce(p_set ->> 'email', email),
    phone = coalesce(p_set ->> 'phone', phone),
    year = coalesce(p_set ->> 'year', year),
    branch = coalesce(p_set ->> 'branch', branch),
    github = coalesce(p_set ->> 'github', github),
    knows = case when p_set ? 'knows' then p_set ->> 'knows' else knows end,
    coding = coalesce((p_set ->> 'coding')::smallint, coding),
    data = coalesce((p_set ->> 'data')::smallint, data),
    ui = coalesce((p_set ->> 'ui')::smallint, ui),
    writing = coalesce((p_set ->> 'writing')::smallint, writing),
    presenting = coalesce((p_set ->> 'presenting')::smallint, presenting),
    github_comfort = coalesce((p_set ->> 'github_comfort')::smallint, github_comfort),
    team_id = case when moves then null else team_id end,
    team_role = case when moves then null else team_role end
  where id = p_student;

  if moves then
    if st.team_id is not null then -- the draft loses its leader if that was them, and goes if nobody is left
      update teams set leader_id = null where id = st.team_id and leader_id = p_student;
      delete from teams t where t.id = st.team_id and not exists (select 1 from students s where s.team_id = t.id);
    end if;
    -- the new college's coordinator sees the emails this student was sent
    update email_log set college_id = p_set ->> 'college_id' where student_id = p_student and college_id = st.college_id;
  end if;
end $$;
revoke all on function public.app_edit_student(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.app_edit_student(uuid, jsonb) to service_role;

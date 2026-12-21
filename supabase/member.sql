insert into public.fg_members (user_id)
select id from auth.users where email = 'REPLACE_WITH_SHARED_LOGIN_EMAIL'
on conflict do nothing;

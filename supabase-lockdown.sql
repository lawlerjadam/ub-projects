-- Run AFTER the app with the sign-in screen is live and you've signed in once.
-- Replaces the open "anyone with the key" access with "signed-in users only".
do $$
declare t text;
begin
  foreach t in array array['leads','proposals','clients','contacts','projects','ideas','tasks','venues'] loop
    execute format('drop policy if exists "temp open access" on %I', t);
    execute format('drop policy if exists "signed in access" on %I', t);
    execute format('create policy "signed in access" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

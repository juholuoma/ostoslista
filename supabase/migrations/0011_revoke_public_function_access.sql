-- Signed-out visitors (anon) must not call helper functions; rls_auto_enable is an internal event-trigger helper.
revoke execute on function public.is_member(uuid) from public, anon;
grant execute on function public.is_member(uuid) to authenticated;
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;

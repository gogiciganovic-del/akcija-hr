-- Dnevno čišćenje starih redaka u deals.
-- 21 dan: detect_new_flyers treba stare retke najviše 14 dana unatrag
-- (WINDOW_DAYS=8 + provjera ranijih dana u istom ISO tjednu).
-- Aktivne akcije (is_active i valid_until > now()) nikad se ne brišu.
-- Ne pokreće se iz ovog repoa automatski.

select cron.unschedule(jobid)
from cron.job
where command = 'delete from public.deals where valid_until < now() - interval ''30 days''';

select cron.schedule(
  'deals-retention',
  '17 3 * * *',
  $$
  delete from public.deals
  where not (is_active and valid_until > now())
    and coalesce(scraped_at, created_at) < now() - interval '21 days';
  $$
);

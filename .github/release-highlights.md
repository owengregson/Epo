<!-- v4.1.0 -->

- Pruning works again. Instagram stopped answering the sorted request Epo used to read the accounts you
  follow, which kept Prune paused. A scan now reads that list page by page before you prune, and a row
  missing from it is never taken as an unfollow.
- Epo refreshes the list of accounts you follow once a month instead of about once a day, so it asks Instagram for
  far less. Every unfollow is still confirmed on the profile before Epo acts.
- New candidates are scored on account size (best near 6,000 followers and 6,000 following), on following
  one to two times as many accounts as follow them, on being private, and on shared followers. Accounts
  below "Lowest score worth following" (0.6 by default, in Advanced settings) are skipped.
- The stage tabs at the top of the window now span its full width.

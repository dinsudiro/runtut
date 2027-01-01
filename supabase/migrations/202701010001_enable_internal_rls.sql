-- Lapisan kedua untuk tabel internal. Peran anon dan authenticated memang tidak diberi akses ke tabel ini,
-- dan fungsi security definer milik pemilik tabel tetap berjalan seperti biasa. Karena itu tidak ada policy.
alter table runtut_private.plan_workspace_owner_invites enable row level security;
alter table runtut_private.team_member_invites enable row level security;
alter table runtut_private.team_pic_profiles enable row level security;
alter table runtut_private.campaign_leads enable row level security;
alter table runtut_private.campaign_lead_followups enable row level security;

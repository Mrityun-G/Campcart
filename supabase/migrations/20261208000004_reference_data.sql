-- =====================================================================
-- CampCart — reference data required in every environment (idempotent)
-- Universities are NOT seeded here: administrators configure them.
-- =====================================================================

insert into public.categories (slug, name, icon, sort_order) values
  ('electronics',        'Electronics',        'cpu',         10),
  ('smart-watches',      'Smart Watches',      'watch',       20),
  ('mobile-phones',      'Mobile Phones',      'smartphone',  30),
  ('laptops',            'Laptops',            'monitor',     40),
  ('books',              'Books',              'book',        50),
  ('academic-materials', 'Academic Materials', 'file-text',   60),
  ('calculators',        'Calculators',        'hash',        70),
  ('bicycles',           'Bicycles',           'navigation',  80),
  ('sports-equipment',   'Sports Equipment',   'target',      90),
  ('furniture',          'Furniture',          'archive',    100),
  ('clothing',           'Clothing',           'shopping-bag',110),
  ('accessories',        'Accessories',        'headphones', 120),
  ('hostel-essentials',  'Hostel Essentials',  'home',       130),
  ('other',              'Other',              'grid',       140)
on conflict (slug) do nothing;

insert into public.system_settings (key, value, description) values
  ('offers.expiry_hours',        '48'::jsonb,   'Hours an unanswered offer/counteroffer stays open'),
  ('listings.expiry_days',       '60'::jsonb,   'Days an approved listing stays live before expiring'),
  ('listings.min_images',        '2'::jsonb,    'Minimum photos required before a listing can be submitted'),
  ('listings.max_images',        '10'::jsonb,   'Maximum photos per listing'),
  ('listings.max_videos',        '3'::jsonb,    'Maximum videos per listing'),
  ('media.max_image_mb',         '10'::jsonb,   'Maximum image upload size (MB)'),
  ('media.max_video_mb',         '50'::jsonb,   'Maximum video upload size (MB)'),
  ('payments.methods',           '["cash", "upi", "other_offline"]'::jsonb, 'Offline settlement methods students may choose'),
  ('messages.per_minute',        '20'::jsonb,   'Messages a student may send per minute'),
  ('messages.per_day',           '400'::jsonb,  'Messages a student may send per day'),
  ('offers.per_hour',            '30'::jsonb,   'Offers a student may create per hour'),
  ('audit.retention_days',       '730'::jsonb,  'Audit log retention (minimum 365)')
on conflict (key) do nothing;

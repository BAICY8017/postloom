-- Add default platform_spec entries for LinkedIn, Pinterest, and Bluesky.

INSERT INTO public.platform_spec (
  platform,
  form,
  label,
  width,
  height,
  aspect_ratio,
  max_images,
  caption_limit,
  hashtag_limit,
  safe_area,
  layout_mode,
  enabled,
  sort_order,
  platform_label
) VALUES
  ('linkedin', 'single', 'LinkedIn 图文', 1200, 627, '1.91:1', 9, 3000, 5, '{}'::jsonb, 'horizontal', true, 70, 'LinkedIn'),
  ('pinterest', 'single', 'Pinterest Pin', 1000, 1500, '2:3', 1, 500, 20, '{}'::jsonb, 'vertical', true, 80, 'Pinterest'),
  ('bluesky', 'carousel', 'Bluesky 图文', 1200, 675, '16:9', 4, 300, 5, '{}'::jsonb, 'horizontal', true, 90, 'Bluesky')
ON CONFLICT (platform, form) DO NOTHING;

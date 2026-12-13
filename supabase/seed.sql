-- ============================================================================
-- Local Development Seed Data — Skill Taxonomy Only (No Credentials / Secrets)
-- ============================================================================

INSERT INTO public.skills (slug, name, category)
VALUES
  ('product-strategy', 'Product Strategy', 'Product'),
  ('go-to-market', 'Go-To-Market', 'Growth'),
  ('fundraising', 'Fundraising', 'Finance'),
  ('b2b-sales', 'B2B Enterprise Sales', 'Growth'),
  ('full-stack-engineering', 'Full-Stack Engineering', 'Engineering'),
  ('ai-ml-systems', 'AI & ML Systems', 'Engineering'),
  ('distributed-systems', 'Distributed Systems', 'Engineering'),
  ('product-design', 'Product Design (UI/UX)', 'Design'),
  ('growth-marketing', 'Growth Marketing', 'Growth'),
  ('developer-relations', 'Developer Relations', 'Community'),
  ('financial-modeling', 'Financial Modeling', 'Finance'),
  ('venture-capital', 'Venture Capital', 'Investing'),
  ('angel-investing', 'Angel Investing', 'Investing'),
  ('recruiting-talent', 'Executive Recruiting', 'Operations'),
  ('security-compliance', 'Security & Compliance', 'Engineering'),
  ('customer-success', 'Customer Success', 'Operations')
ON CONFLICT (slug) DO NOTHING;

# Client Setup: client branding and the trial period (migration 10860)

Settings gains a first, clearly named tab, **Client Setup**, holding everything client-related at installation in one
place. Client branding (white-label) sets the client fingerprint once: name, logo, colours and the surfaces they show
on (sign-in page, app, reports, emails), display only; the client name is stored separately and never rewrites the
product name, so a switched-off surface shows the product name again. The trial period is settings only: duration,
demo data, banner, audience, warning window and expiry behaviour, enforced at expiry (read only / block sign-in,
System Admin exempt). Both are admin settings, off by default, saved with a reason, a step-up
and If-Match, and audited. The public branding read serves the fingerprint only while it may show on login, and the
trial reads enforce the admins audience server-side. Contract 0.15.10860.

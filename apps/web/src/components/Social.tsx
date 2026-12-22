import { SOCIAL } from '@/lib/site';

/** Filled brand marks: X and GitHub (shapes from Simple Icons, CC0) and a mail envelope. */
const MARKS = {
  x: 'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z',
  github:
    'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12',
  email: 'M2.5 4.5h19A1.5 1.5 0 0 1 23 6v12a1.5 1.5 0 0 1-1.5 1.5h-19A1.5 1.5 0 0 1 1 18V6a1.5 1.5 0 0 1 1.5-1.5Zm.9 2.2v.3l8.6 6 8.6-6v-.3H3.4Zm17.2 2.6-8.6 6-8.6-6V17h17.2V9.3Z',
} as const;

export type SocialName = keyof typeof MARKS;

export function SocialMark({ name, size = 18 }: { name: SocialName; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true" focusable="false">
      <path d={MARKS[name]} fillRule="evenodd" />
    </svg>
  );
}

const ITEMS: { name: SocialName; label: string; href: string; text: string }[] = [
  { name: 'x', label: 'INKING on X', href: SOCIAL.x.href, text: SOCIAL.x.label },
  { name: 'github', label: 'INKING on GitHub', href: SOCIAL.github.href, text: SOCIAL.github.label },
  { name: 'email', label: `Email ${SOCIAL.email.address}`, href: `mailto:${SOCIAL.email.address}`, text: SOCIAL.email.address },
];

/** One social link. Without an href it is a plain mark: visible, not clickable. */
export function SocialLink({ name, className, size }: { name: SocialName; className: string; size?: number }) {
  const it = ITEMS.find((i) => i.name === name)!;
  if (!it.href)
    return (
      <span className={className} data-off="" title={`${it.text}: no account yet`} aria-label={`${it.label}: no account yet`} role="img">
        <SocialMark name={name} size={size} />
      </span>
    );
  const outside = it.href.startsWith('http');
  return (
    <a className={className} href={it.href} aria-label={it.label} title={it.label} {...(outside ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
      <SocialMark name={name} size={size} />
    </a>
  );
}

/** Row of icons for the footer and the phone menu, with the email written out. */
export function SocialRow() {
  return (
    <div className="social">
      <SocialLink name="x" className="icon-btn social-btn" />
      <SocialLink name="github" className="icon-btn social-btn" />
      <a className="social-mail" href={`mailto:${SOCIAL.email.address}`}>
        <SocialMark name="email" size={16} />
        {SOCIAL.email.address}
      </a>
    </div>
  );
}

import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: '设置密码 · Postloom',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default function PasswordLayout({ children }: { children: React.ReactNode }) {
  return children
}

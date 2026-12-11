export function passwordIssues(pw: string): string[] {
  const issues: string[] = []
  if (pw.length < 12) issues.push('至少 12 位')
  if (pw.length > 128) issues.push('最多 128 位')
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw)) issues.push('大小写字母都要有')
  if (!/[0-9]/.test(pw)) issues.push('要有数字')
  if (!/[^a-zA-Z0-9]/.test(pw)) issues.push('要有符号')
  if (/^(admin|password|12345|qwerty)/i.test(pw)) issues.push('不要用 admin/password 这类开头')
  return issues
}

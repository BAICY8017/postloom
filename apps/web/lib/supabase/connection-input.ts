export function validHostedProject(url: string) {
  return /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)
}

function hasLegacyRole(value: string, role: 'anon' | 'service_role') {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(value)) return false
  try {
    const payload = value.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(payload)).role === role
  } catch {
    return false
  }
}

export function validPublicKey(value: string) {
  return value.length <= 2048 && (/^sb_publishable_[\w-]+$/.test(value) || hasLegacyRole(value, 'anon'))
}

export function validServerKey(value: string) {
  return value.length <= 2048 && (/^sb_secret_[\w-]+$/.test(value) || hasLegacyRole(value, 'service_role'))
}

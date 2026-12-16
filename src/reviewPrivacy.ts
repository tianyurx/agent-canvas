// A JS word boundary skips the underscore in DB_PASSWORD. Check field
// suffixes at an assignment, so token_count and sort_key stay usable.
const assignment=/(?:^|[^a-z0-9])(?:password|passwd|secret|token|bearer|credentials?|authorization|cookie|pin|(?:api|access|private|secret|signing|auth|client)_?key)(?:_\d+)?["'\x60]?\s*[:=]/i

export function hasCredentialAssignment(text:string){
  // An edited Markdown draft may already contain escaped underscores.
  return assignment.test(text.normalize('NFKC').replace(/\\_/g,'_'))
}

// Keep the existing precautionary checks for paths, identifiers and prose.
const privateText=/[/\\@~<>]|[a-z]+:|\b(?:secret|bearer|password|token|private|credential|authorization|cookie|key|api[-_ ]?key|confidential|pin)\b|密钥|凭据|机密|密码|私密|手机号|住址|\d{6}|(?:\d[ ().+-]*){8}|[a-z0-9_-]{22}|(?:sk|ghp|github_pat)[_-]|\.[a-z]{2,5}\b|[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/i

export function isPublicCriterion(text:string){
  return !hasCredentialAssignment(text)&&!privateText.test(text.normalize('NFKC'))
}

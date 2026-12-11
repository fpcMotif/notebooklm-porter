import { describe, expect, it } from 'vitest'
import { parseNblmHome } from './parse'

const LOGGED_IN_WITH_OPEP7C = `
<html><head><script>
var data = {"SNlM0e":"AF1qip_csrf-token-abc123","FdrFJe":"-1234567890123456789","oPEP7c":"user@gmail.com","otherKey":"ignored"};
</script></head></html>
`

const LOGGED_IN_GENERIC_EMAIL_ONLY = `
<html><head><script>
var data = {"SNlM0e":"AF1qip_csrf-token-xyz789","someField":"not-an-email","accountLabel":"jane.doe@example.co.uk"};
</script></head></html>
`

const LOGGED_OUT = `
<html><head><script>
var data = {"someOtherKey":"value","noCsrfHere":true};
</script></head></html>
`

const GARBAGE = `not even html <<<>>> {{{ malformed`

describe('parseNblmHome', () => {
  it('parses a logged-in page with oPEP7c email and FdrFJe f.sid', () => {
    const result = parseNblmHome(LOGGED_IN_WITH_OPEP7C)
    expect(result).toEqual({
      loggedIn: true,
      email: 'user@gmail.com',
      csrfToken: 'AF1qip_csrf-token-abc123',
      fSid: '-1234567890123456789',
    })
  })

  it('falls back to the first quoted email-looking string when oPEP7c is absent', () => {
    const result = parseNblmHome(LOGGED_IN_GENERIC_EMAIL_ONLY)
    expect(result).toEqual({
      loggedIn: true,
      email: 'jane.doe@example.co.uk',
      csrfToken: 'AF1qip_csrf-token-xyz789',
    })
    expect('fSid' in result).toBe(false)
  })

  it('reports loggedIn false and omits email/csrfToken/fSid keys when no SNlM0e is present', () => {
    const result = parseNblmHome(LOGGED_OUT)
    expect(result).toEqual({ loggedIn: false })
    expect('email' in result).toBe(false)
    expect('csrfToken' in result).toBe(false)
    expect('fSid' in result).toBe(false)
  })

  it('ignores whitespace-only oPEP7c and falls back to a generic email when present', () => {
    const html = `{"SNlM0e":"csrf-1","oPEP7c":"   ","account":"fallback@example.com"}`
    expect(parseNblmHome(html)).toEqual({
      loggedIn: true,
      email: 'fallback@example.com',
      csrfToken: 'csrf-1',
    })
  })

  it('omits email when oPEP7c is whitespace-only and no generic email is present', () => {
    const html = `{"SNlM0e":"csrf-1","oPEP7c":"   "}`
    const result = parseNblmHome(html)
    expect(result).toEqual({ loggedIn: true, csrfToken: 'csrf-1' })
    expect('email' in result).toBe(false)
  })

  it('handles garbage HTML without throwing', () => {
    const result = parseNblmHome(GARBAGE)
    expect(result).toEqual({ loggedIn: false })
  })
})

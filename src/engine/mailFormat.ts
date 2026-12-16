// Pure mail helpers with no imports, so the Gmail client can be loaded without the survey screens.
const EMAIL = /^[\w.%+-]+@[\w.-]+\.[a-z]{2,}$/i
/** One or more addresses separated by commas; no display names, no line breaks. */
export function validRecipients(value: string) {
  const list = value.split(/[,、]/).map(v => v.trim()).filter(Boolean)
  return list.length > 0 && list.every(v => EMAIL.test(v))
}

function utf8Base64(value: string) {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').trim()
/** RFC 2822 message as Gmail's API wants it (base64url). Header values cannot carry line breaks. */
export function gmailRaw({ to, subject, body }: { to: string; subject: string; body: string }, parent?: string) {
  const encoded = utf8Base64(body.replace(/\r?\n/g, '\r\n')).replace(/.{1,76}/g, '$&\r\n')
  if (parent && !/^<[^<>\s]+@[^<>\s]+>$/.test(parent)) throw Error('Invalid parent message ID')
  const headers = [
    ...(parent ? ['In-Reply-To: ' + parent, 'References: ' + parent] : []),
    ...(oneLine(to) ? ['To: ' + oneLine(to).split(/[,、]/).map(v => v.trim()).filter(Boolean).join(', ')] : []),
    'Subject: =?UTF-8?B?' + utf8Base64(oneLine(subject)) + '?=',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ]
  const message = headers.join('\r\n') + '\r\n\r\n' + encoded
  return utf8Base64(message).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

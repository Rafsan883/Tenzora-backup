import process from 'node:process';

const RESEND_API_URL = 'https://api.resend.com/emails';

// Email delivery: Resend first, Gmail SMTP fallback.
// Root cause of the 2027-01-02 outage: RESEND_FROM was
// "TenZora <noreply@tenzora.net>", but tenzora.net has no DNS at all, so
// the domain can never be verified in Resend and every send was rejected —
// magic links and signup verification both silently never arrived. The
// Gmail SMTP credentials (EMAIL_HOST/USER/PASS) were already configured,
// so they are the fallback until a real domain is verified in Resend and
// RESEND_FROM points at it (then Resend succeeds first again).

const b64 = (value) => Buffer.from(String(value), 'utf8').toString('base64');
const dotStuff = (value) => String(value).replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');

async function sendViaResend(options, to) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM?.trim() || process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) {
    const error = new Error('Resend email delivery is not configured.');
    error.code = 'EMAIL_NOT_CONFIGURED';
    throw error;
  }
  let response;
  try {
    response = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: options.subject,
        text: options.message,
        ...(options.html ? { html: options.html } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (cause) {
    const error = new Error(`Could not reach Resend: ${cause.message}`);
    error.code = 'RESEND_NETWORK_ERROR';
    error.cause = cause;
    throw error;
  }
  const bodyText = await response.text();
  let body;
  try {
    body = bodyText ? JSON.parse(bodyText) : {};
  } catch {
    body = { message: bodyText };
  }
  if (!response.ok) {
    const error = new Error(body.message || `Resend rejected the email request (${response.status}).`);
    error.code = 'RESEND_API_ERROR';
    error.status = response.status;
    error.response = body;
    throw error;
  }
  return body;
}

// Minimal SMTP client over Cloudflare TCP sockets (implicit TLS, port 465).
// Only runs inside the Worker/DO runtime; elsewhere it throws and the
// caller reports the Resend error.
async function sendViaGmailSmtp(options, to) {
  const host = process.env.EMAIL_HOST?.trim() || 'smtp.gmail.com';
  const port = Number(process.env.EMAIL_PORT || 465);
  const user = process.env.EMAIL_USER?.trim();
  const pass = process.env.EMAIL_PASS?.trim();
  const from = process.env.EMAIL_FROM?.trim() || user;
  if (!user || !pass || !from) {
    const error = new Error('Gmail SMTP delivery is not configured.');
    error.code = 'EMAIL_NOT_CONFIGURED';
    throw error;
  }
  let connect;
  try {
    ({ connect } = await import('cloudflare:sockets'));
  } catch {
    const error = new Error('SMTP fallback is only available in the Cloudflare runtime.');
    error.code = 'SMTP_UNAVAILABLE';
    throw error;
  }
  const socket = connect(
    { hostname: host, port },
    { secureTransport: port === 465 ? 'on' : 'starttls', allowHalfOpen: false },
  );
  const writer = socket.writable.getWriter();
  const reader = socket.readable.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const readReply = async () => {
    for (;;) {
      const lines = buffer.split('\r\n');
      for (let i = 0; i < lines.length - 1; i += 1) {
        if (/^\d{3} /.test(lines[i])) {
          const reply = lines.slice(0, i + 1).join('\n');
          buffer = lines.slice(i + 1).join('\r\n');
          return reply;
        }
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('SMTP connection closed unexpectedly.');
      buffer += decoder.decode(value, { stream: true });
    }
  };
  const command = async (line, expect) => {
    if (line) await writer.write(new TextEncoder().encode(`${line}\r\n`));
    const reply = await readReply();
    const code = Number(reply.slice(0, 3));
    if (!expect.includes(code)) {
      const error = new Error(`SMTP rejected (${code}): ${reply.slice(0, 200)}`);
      error.code = 'SMTP_API_ERROR';
      error.status = code;
      throw error;
    }
    return reply;
  };
  try {
    await command(null, [220]);
    await command('EHLO tenzoraonline.cv', [250]);
    await command('AUTH LOGIN', [334]);
    await command(b64(user), [334]);
    await command(b64(pass), [235]);
    await command(`MAIL FROM:<${from}>`, [250]);
    await command(`RCPT TO:<${to}>`, [250, 251]);
    await command('DATA', [354]);
    const boundary = `tenzora-${Date.now().toString(36)}`;
    const headers = [
      `From: TenZora <${from}>`,
      `To: ${to}`,
      `Subject: ${options.subject}`,
      'MIME-Version: 1.0',
    ];
    let body;
    if (options.html) {
      headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
      body = [
        `--${boundary}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        dotStuff(options.message || ''),
        `--${boundary}`,
        'Content-Type: text/html; charset=utf-8',
        '',
        dotStuff(options.html),
        `--${boundary}--`,
      ].join('\r\n');
    } else {
      headers.push('Content-Type: text/plain; charset=utf-8');
      body = dotStuff(options.message || '');
    }
    await writer.write(new TextEncoder().encode(`${headers.join('\r\n')}\r\n\r\n${body}\r\n.\r\n`));
    await command(null, [250]);
    await command('QUIT', [221]).catch(() => {});
    return { id: 'gmail-smtp', provider: 'gmail-smtp' };
  } finally {
    try { await writer.close(); } catch { /* already closed */ }
    try { socket.close(); } catch { /* already closed */ }
  }
}

const sendEmail = async (options) => {
  const to = typeof options.email === 'string' ? options.email.trim() : '';
  if (!to) {
    const error = new Error('No recipient email address.');
    error.code = 'EMAIL_NOT_CONFIGURED';
    throw error;
  }
  try {
    return await sendViaResend(options, to);
  } catch (resendError) {
    console.error('RESEND SEND FAILED, trying Gmail SMTP fallback:', resendError.message);
    try {
      return await sendViaGmailSmtp(options, to);
    } catch (smtpError) {
      const error = new Error(`Email delivery failed. Resend: ${resendError.message} Gmail SMTP: ${smtpError.message}`);
      error.code = 'EMAIL_SEND_FAILED';
      error.cause = smtpError;
      throw error;
    }
  }
};

export default sendEmail;

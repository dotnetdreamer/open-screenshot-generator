/// <reference path="../../pb-data/types.d.ts" />

/**
 * The email that carries a sign-in code: subject, HTML and plain text.
 *
 * A plain module like lib/openscreengen.js (no `.pb.js`, so PocketBase does not
 * load it as a hook), reached with `require` from 045_email_auth.pb.js.
 *
 * The HTML is tables and inline styles because that is what mail clients
 * render alike. No images: most clients block them until asked, and the code
 * must read with pictures off. The colours are the editor's: the slate blue of
 * the logo and the warm gold of its handles.
 *
 * The code is in the subject so it shows in the notification on the phone the
 * person is probably holding. Nothing here names the account, the editor or the
 * device that asked, so a code sent to the wrong person says nothing about the
 * person who typed the address.
 */

/** Escapes text for HTML. The code is digits, but the minutes come from a row. */
function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function minutesText(minutes) {
  const n = Math.max(1, Math.round(Number(minutes) || 10));
  return n === 1 ? '1 minute' : `${n} minutes`;
}

function subject(code) {
  return `${code} is your Open Screenshot Generator code`;
}

function text(code, minutes) {
  return [
    'Your Open Screenshot Generator sign-in code',
    '',
    `    ${code}`,
    '',
    `Enter this code in the app within ${minutesText(minutes)}`,
    '',
    'You can ignore this email if someone else requested the code',
    '',
    'Open Screenshot Generator, openscrgen.app',
  ].join('\n');
}

function html(code, minutes) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(subject(code))}</title>
</head>
<body style="margin:0;padding:0;background:#eeeeec;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">Enter ${esc(code)} in the app within ${esc(minutesText(minutes))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eeeeec;">
  <tr>
    <td align="center" style="padding:40px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#f7f7f5;border:1px solid #e2e2df;border-radius:24px;">
        <tr>
          <td style="padding:36px 36px 8px 36px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td style="width:10px;height:10px;border-radius:5px;background:#5f9ea0;"></td>
                <td style="padding-left:10px;font-family:'SF Mono',SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;letter-spacing:2px;color:#3b4a4b;text-transform:uppercase;">Open Screenshot Generator</td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 36px 0 36px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
            <h1 style="margin:0;font-size:30px;line-height:1.1;letter-spacing:-0.5px;font-weight:700;color:#141a1b;">Your sign-in code</h1>
            <p style="margin:14px 0 0 0;font-size:15px;line-height:1.5;color:#4b5556;">Enter this code in the app within ${esc(minutesText(minutes))}</p>
          </td>
        </tr>
        <tr>
          <td align="left" style="padding:28px 16px 4px 16px;">
            <span style="display:inline-block;padding:12px 16px;border:1px solid #d9e4e4;border-radius:12px;background:#ffffff;font-family:SFMono-Regular,Menlo,Consolas,monospace;font-size:28px;letter-spacing:5px;font-weight:600;color:#1d2b2c;">${esc(code)}</span>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 36px 36px 36px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
            <div style="height:1px;background:#e2e2df;margin-bottom:20px;"></div>
            <p style="margin:0;font-size:13px;line-height:1.55;color:#6b7475;">You can ignore this email if someone else requested the code</p>
          </td>
        </tr>
      </table>
      <p style="margin:18px 0 0 0;font-family:'SF Mono',SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;letter-spacing:1.5px;color:#8a9192;text-transform:uppercase;">openscrgen.app</p>
    </td>
  </tr>
</table>
</body>
</html>`;
}

module.exports = { subject, text, html };

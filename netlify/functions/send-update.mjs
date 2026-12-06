
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_PUBLISHABLE_KEY;

export const handler = async (event) => {
  const reply = (statusCode, message) => ({
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message })
  });

  if (process.env.ENABLE_EMAIL !== 'true') {
    return reply(503, 'Email disabled during staging');
  }

  if (event.httpMethod !== 'POST') {
    return reply(405, 'Method not allowed');
  }

  const authorization =
    event.headers.authorization ||
    event.headers.Authorization;

  if (!authorization?.startsWith('Bearer ')) {
    return reply(401, 'Sign in required');
  }

  const headers = {
    apikey: key,
    Authorization: authorization,
    'Content-Type': 'application/json'
  };

  const rpc = async (name, body) =>
    fetch(url + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });

  try {
    const admin = await rpc('cc_admin', {});

    if (!admin.ok || await admin.json() !== true) {
      return reply(403, 'Administrator required');
    }

    const {
      ids,
      expectedRecipient,
      subject,
      customBody
    } = JSON.parse(event.body || '{}');

    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 100 ||
      ids.some(x =>
        typeof x !== 'string' ||
        !/^[0-9a-f-]{36}$/i.test(x)
      )
    ) {
      return reply(400, 'Invalid selection');
    }

    const q = await fetch(
      url +
      '/rest/v1/repair_orders?id=in.(' +
      ids.join(',') +
      ')&select=id,customer_account_id,account_type,email,work_order_number,brand,model,serial_number,repair_stage,repair_description,estimate_total,tracking_number,shipping_carrier',
      { headers }
    );

    if (!q.ok) {
      return reply(400, 'Cannot read repairs');
    }

    const rows = await q.json();
    const account = rows[0]?.customer_account_id;

    if (
      rows.length !== new Set(ids).size ||
      !rows.length ||
      rows.some(r => r.customer_account_id !== account) ||
      (!account && rows.length > 1)
    ) {
      return reply(
        400,
        'Select one linked customer account, or one unlinked repair'
      );
    }

    let accountEmail = '';

    if (account) {
      const aq = await fetch(
        url +
        '/rest/v1/customer_accounts?id=eq.' +
        account +
        '&active=eq.true&select=email',
        { headers }
      );

      if (!aq.ok) {
        return reply(400, 'Customer account unavailable');
      }

      const accounts = await aq.json();

      if (accounts.length !== 1) {
        return reply(400, 'Customer account unavailable');
      }

      accountEmail = accounts[0].email || '';
    }

    const recipients = rows.map(r =>
      (
        r.account_type === 'Wholesale'
          ? accountEmail.trim() || r.email || ''
          : r.email || accountEmail
      ).trim()
    );

    const to = recipients[0];

    if (
      !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to) ||
      recipients.some(
        x => x.toLowerCase() !== to.toLowerCase()
      )
    ) {
      return reply(400, 'Missing or different customer emails');
    }

    if (
      typeof expectedRecipient !== 'string' ||
      expectedRecipient.trim().toLowerCase() !== to.toLowerCase()
    ) {
      return reply(
        409,
        'Recipient changed. Close and reopen the email preview.'
      );
    }

    const {
      RESEND_API_KEY,
      EMAIL_FROM,
      EMAIL_REPLY_TO,
      APP_URL
    } = process.env;

    if (!RESEND_API_KEY || !EMAIL_FROM || !APP_URL) {
      console.error('Email configuration missing', {
        hasApiKey: Boolean(RESEND_API_KEY),
        hasEmailFrom: Boolean(EMAIL_FROM),
        hasAppUrl: Boolean(APP_URL)
      });

      return reply(500, 'Email configuration missing');
    }

    if (
      typeof subject !== 'string' ||
      !subject.trim() ||
      subject.length > 200 ||
      typeof customBody !== 'string' ||
      !customBody.trim() ||
      customBody.length > 20000
    ) {
      return reply(400, 'Invalid message');
    }

    const text =
      customBody + '\n\nCustomer portal: ' + APP_URL;

    console.info('Attempting Resend email request');

    const sent = await fetch(
      'https://api.resend.com/emails',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + RESEND_API_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: EMAIL_FROM,
          to: [to],
          reply_to: EMAIL_REPLY_TO || undefined,
          subject: subject.trim(),
          text
        })
      }
    );

    if (!sent.ok) {
      const errorData = await sent.json().catch(() => ({}));

      const errorName =
        typeof errorData.name === 'string' &&
        /^[a-zA-Z0-9_-]{1,80}$/.test(errorData.name)
          ? errorData.name
          : 'unknown_error';

      console.error('Resend rejected email', {
        status: sent.status,
        errorName
      });

      return reply(
        502,
        'Resend rejected the email. Check Netlify function logs.'
      );
    }

    const result = await sent.json();

    console.info('Email accepted by Resend', {
      resendId: result.id
    });

    const log = await rpc('cc_email_record', {
      p_ids: ids,
      p_body: 'Resend ID: ' + result.id + '\n' + text,
      p_kind: 'Accepted by Resend'
    });

    if (!log.ok) {
      console.error('Email history recording failed', {
        status: log.status
      });
    }

    return reply(
      200,
      log.ok
        ? 'Email accepted by Resend.'
        : 'Email accepted by Resend, but history recording failed. Do not resend automatically.'
    );

  } catch (error) {
    console.error('Send-update function failed', {
      errorType: error?.name || 'UnknownError'
    });

    return reply(
      500,
      'Request failed; check Netlify and Resend logs before retrying.'
    );
  }
};

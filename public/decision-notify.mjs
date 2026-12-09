
export const config = {
  schedule: '*/5 * * * *'
};

export default async function () {
  if (process.env.ENABLE_EMAIL !== 'true') {
    console.log('Automatic emails disabled.');
    return new Response('Email disabled');
  }

  const {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    RESEND_API_KEY,
    EMAIL_FROM,
    EMAIL_REPLY_TO,
    APP_URL
  } = process.env;

  if (
    !SUPABASE_URL ||
    !SUPABASE_SERVICE_ROLE_KEY ||
    !RESEND_API_KEY ||
    !EMAIL_FROM ||
    !APP_URL
  ) {
    console.error('Decision notification configuration missing');
    return new Response('Configuration missing', {
      status: 500
    });
  }

  const headers = {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY,
    'Content-Type': 'application/json'
  };

  const base =
    SUPABASE_URL + '/rest/v1/cc_decision_outbox';

  try {
    const q = await fetch(
      base + '?sent_at=is.null&v57_held=eq.false&order=created_at.asc&limit=20',
      { headers }
    );

    if (!q.ok) {
      console.error('Outbox read failed', q.status);
      return new Response('Outbox read failed', {
        status: 500
      });
    }

    const rows = await q.json();

    console.log('Pending decision notifications:', rows.length);

    let delivered = 0;
    let failed = 0;

    for (const row of rows) {
      try {
        const sent = await fetch(
          'https://api.resend.com/emails',
          {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + RESEND_API_KEY.trim(),
              'Content-Type': 'application/json',
              'Idempotency-Key': 'cc-decision-' + row.id
            },
            body: JSON.stringify({
              from: EMAIL_FROM.trim(),
              to: [row.recipient],
              reply_to: EMAIL_REPLY_TO || 'tim@cleancamera.com',
              subject: row.subject,
              text: row.body + '\n\n' + APP_URL
            })
          }
        );

        if (!sent.ok) {
          const error = await sent.json().catch(() => ({}));

          console.error('Decision email rejected', {
            id: row.id,
            status: sent.status,
            errorName: error.name || 'unknown'
          });

          failed++;
          continue;
        }

        const result = await sent.json();

        const mark = await fetch(
          base + '?id=eq.' + row.id + '&sent_at=is.null',
          {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
              sent_at: new Date().toISOString()
            })
          }
        );

        if (!mark.ok) {
          console.error(
            'Email accepted but outbox update failed',
            row.id
          );

          failed++;
          continue;
        }

        delivered++;

        console.log('Decision email accepted', {
          id: row.id,
          resendId: result.id
        });

      } catch (error) {
        failed++;
        console.error('Decision notification request failed', row.id);
      }
    }

    console.log('Notification run complete', {
      accepted: delivered,
      failed
    });

    return new Response(
      JSON.stringify({
        accepted: delivered,
        failed
      }),
      {
        status: failed ? 502 : 200,
        headers: {
          'Content-Type': 'application/json'
        }
      }
    );

  } catch (error) {
    console.error('Decision notification function failed');

    return new Response('Notification function failed', {
      status: 500
    });
  }
}

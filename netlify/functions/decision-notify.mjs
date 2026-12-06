
export const config = {
  schedule: '*/5 * * * *'
};

export default async function () {
  console.log(
    'Automatic email notifications are temporarily disabled.'
  );

  return new Response(
    'Automatic email notifications disabled.',
    { status: 200 }
  );
}

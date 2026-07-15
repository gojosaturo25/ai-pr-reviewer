import crypto from 'crypto';

const payload = {
  action: 'opened',
  number: 1,
  pull_request: {
    number: 1,
    title: 'Test PR',
    base: { repo: { owner: { login: 'testowner' }, name: 'testrepo' } }
  },
  repository: {
    owner: { login: 'testowner' },
    name: 'testrepo'
  },
  installation: { id: 1234567 }
};

const payloadString = JSON.stringify(payload);
const secret = 'my-super-secret-123';
const signature = crypto.createHmac('sha256', secret).update(payloadString).digest('hex');

fetch('http://localhost:3001/api/webhooks/github', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-github-event': 'pull_request',
    'x-github-delivery': 'dummy-delivery-id',
    'x-hub-signature-256': `sha256=${signature}`
  },
  body: payloadString
})
.then(async res => {
  console.log('Status:', res.status);
  console.log('Body:', await res.text());
})
.catch(err => console.error(err));

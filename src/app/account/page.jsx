import ClientApp from '../../ClientApp';
export const metadata = { title: 'RemoveGreen Account, Credits, and Video Dashboard Online', description: 'Manage your RemoveGreen subscription, video processing credits, AI jobs, Google account connection, payment status, and account settings securely.', keywords: 'RemoveGreen account, video credits, AI jobs, subscriptions, Google Sign-In, payment and settings', robots: { index: false, follow: false }, alternates: { canonical: '/account' } };
export default function Page() { return <ClientApp initialPath="/account" />; }

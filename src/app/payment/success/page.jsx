import ClientApp from '../../../ClientApp';

export const metadata = {
  title: 'Payment Successful | RemoveGreen',
  description: 'Your RemoveGreen subscription payment was received.',
  robots: { index: false, follow: false },
  alternates: { canonical: '/payment/success' },
};

export default function Page() {
  return <ClientApp initialPath="/payment/success" />;
}

import ClientApp from '../../ClientApp';
export const metadata = { title: 'Pricing — Green Screen Removal and AI Credits | RemoveGreen', description: 'Compare Free, Starter, Creator, and Pro plans for green screen video removal, AI enhancements, export credits, and professional background replacement.', keywords: 'green screen video pricing, RemoveGreen credits, AI video enhancement, background replacement plans', alternates: { canonical: '/pricing' }, openGraph: { title: 'Pricing — Green Screen Removal and AI Credits | RemoveGreen', description: 'Compare Free, Starter, Creator, and Pro plans for green screen video removal, AI enhancements, export credits, and professional background replacement.', url: '/pricing', type: 'website', images: [{ url: '/og-image.png' }] } };
const plans = [
  { name: 'Starter', price: '$9.99', credits: '200 Credits/month' },
  { name: 'Creator', price: '$24.99', credits: '1,000 Credits/month' },
  { name: 'Pro', price: '$49.99', credits: '2,000 Credits/month' },
];

export default function Page() {
  return <main>
    <section aria-labelledby="pricing-title">
      <h1 id="pricing-title">Pricing</h1>
      <p>Choose a monthly plan for green screen video exports and AI enhancements.</p>
      <div>
        {plans.map((plan) => <article key={plan.name}>
          <h2>{plan.name}</h2>
          <p><strong>{plan.price}</strong> / month</p>
          <p>{plan.credits}</p>
          <ul>
            <li>1080p WebM and MP4 exports</li>
            <li>AI Enhance</li>
            <li>Credits reset monthly</li>
          </ul>
        </article>)}
      </div>
      <p>These are display prices only. PayPal plan details have not been verified, and the payment flow has not been validated.</p>
    </section>
  </main>;
}

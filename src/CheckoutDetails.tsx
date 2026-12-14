export type Checkout = { branch: string | null; commit: string | null; index: boolean }

export function sameCheckout(a?: Checkout | null, b?: Checkout | null) {
  if (!a || !b) return a === b
  return a.branch === b.branch && a.commit === b.commit && a.index === b.index
}

export function CheckoutDetails({ checkout }: { checkout?: Checkout | null }) {
  if (checkout === undefined) return null
  return <div className="checkout-details">
    <dt>Git checkout</dt>
    <dd>{checkout ? <>
      <bdi>{checkout.branch ?? 'Detached HEAD'}</bdi>
      {' · '}<code title={checkout.commit ?? undefined}>{checkout.commit?.slice(0, 12) ?? 'No commit resolved'}</code>
      {' · '}{checkout.index ? 'Index recorded' : 'No index'}
    </> : 'No Git metadata at workspace root'}</dd>
  </div>
}

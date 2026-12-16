import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { NextIntlClientProvider } from 'next-intl'
import { expect, it } from 'vitest'
import { AmountInput, ExpenseKindToggle } from '@/components/expenses/amount-fields'
import { signedAmount } from '@/lib/expenses/signed-amount'
import messages from '@/messages/sv.json'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Form() {
  const [text, setText] = useState('33.88')
  const [refund, setRefund] = useState(false)
  return createElement(
    'div',
    null,
    createElement(ExpenseKindToggle, { isRefund: refund, onChange: setRefund }),
    createElement(AmountInput, { value: text, onValueChange: setText, onRefund: () => setRefund(true) }),
    createElement('output', null, String(signedAmount(text, refund))),
  )
}

it('turns a typed minus into a refund, and lets the user switch back', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () =>
    // eslint-disable-next-line react/no-children-prop -- the provider requires children in its props type
    root.render(createElement(NextIntlClientProvider, { locale: 'sv', messages, children: createElement(Form) })),
  )
  const input = host.querySelector('input')!
  const type = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const pressed = () => host.querySelector('[aria-pressed="true"]')!.textContent
  const output = () => host.querySelector('output')!.textContent

  expect([pressed(), output()]).toEqual(['Utgift', '33.88'])
  await type('-33.88')
  expect([pressed(), input.value, output()]).toEqual(['Återbetalning', '33.88', '-33.88'])
  await type('')
  expect([pressed(), output()]).toEqual(['Återbetalning', 'null'])
  await type('33,88')
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-pressed="false"]')!.click())
  expect([pressed(), output()]).toEqual(['Utgift', '33.88'])
  await act(async () => root.unmount())
})

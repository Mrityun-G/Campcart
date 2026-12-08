import { Body, Card, Display, Micro, Notice, Screen, SectionHeader } from '@/components/ui'
import { space } from '@/theme'

const SAFETY = [
  ['Meet safely', 'Choose a busy, well-lit public spot on campus. Tell someone where you are going. Do not share live location through CampCart.'],
  ['Check before paying', 'Inspect the item and test it where possible. Make sure accessories and condition match the listing before you pay.'],
  ['Verify payments yourself', 'For UPI, open your own bank or UPI app and check the transaction. Never trust a screenshot as proof of payment.'],
  ['Keep secrets private', 'Never share OTPs, passwords, UPI PINs, card details or account recovery codes—not even with someone claiming to be support.'],
  ['Keep conversations here', 'Use product-linked chat so you can report concerning messages. Be cautious with shortened links or requests to pay outside an agreed in-person exchange.'],
  ['Report problems', 'Use Report on a listing, student profile, chat or deal. University moderators can review reports and ask for evidence.'],
]

export default function HelpScreen() {
  return (
    <Screen>
      <Micro>CampCart support</Micro>
      <Display size={36}>Buy smart. Stay safe.</Display>
      <Body muted style={{ marginTop: space.sm }}>CampCart connects students for in-person, student-to-student exchanges. It does not hold money or verify offline payments.</Body>
      <SectionHeader title="Before you meet" />
      {SAFETY.map(([title, body]) => (
        <Card key={title} style={{ marginBottom: space.sm }}>
          <Micro>{title}</Micro>
          <Body style={{ marginTop: 4 }}>{body}</Body>
        </Card>
      ))}
      <Notice tone="warning" title="Urgent safety concern?">
        Contact your campus security or local emergency services. CampCart reports are not an emergency response channel.
      </Notice>
    </Screen>
  )
}

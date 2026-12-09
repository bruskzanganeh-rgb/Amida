import Link from 'next/link'
import type { Metadata } from 'next'
import { ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronRight, FileText, Music2, Receipt, ScanLine, Sparkles, Users, Wallet } from 'lucide-react'
import { PricingSection } from '@/components/landing/pricing-section'
import './landing.css'

export const metadata: Metadata = {
  title: 'Your music career, organized',
  description: 'Amida brings your gigs, invoices, receipts and calendar into one workspace built for working musicians. Start free.',
  alternates: { canonical: 'https://amida.babalisk.com' },
}

const features = [
  { icon: CalendarDays, index:'01', title:'Know what’s next.', text:'Keep rehearsals, sessions and gigs in one calendar. Track dates, venues, fees and replies without juggling separate notes.' },
  { icon: FileText, index:'02', title:'Get paid with confidence.', text:'Create invoices from completed gigs. Review every line, include expenses, send a PDF and keep track of what’s outstanding.' },
  { icon: Receipt, index:'03', title:'Keep the receipt. Lose the paperwork.', text:'Scan receipts and import schedules with Amida Smart Import. Review the extracted details before they are saved.' },
  { icon: Wallet, index:'04', title:'See how your work adds up.', text:'See your completed work, invoiced amounts and upcoming fees. Know where your time and income are going.' },
]

function ProductPreview() {
  return <div className="landing-preview-wrap" aria-label="Illustration of Amida with example data">
    <div className="landing-preview-glow" aria-hidden="true" />
    <div className="landing-preview">
      <aside className="landing-preview-sidebar"><span className="landing-brand preview-brand"><img src="/amida-wordmark-light.svg" alt="Amida" width="82" height="21" /></span><div><span className="preview-nav-active"><Music2 size={15}/> Overview</span><span><CalendarDays size={15}/> Gigs</span><span><FileText size={15}/> Invoices</span><span><Receipt size={15}/> Expenses</span></div><div className="preview-account"><Users size={15}/> My workspace</div></aside>
      <div className="landing-preview-main">
        <div className="preview-top"><span>Overview</span><span className="preview-label">Example workspace</span></div>
        <div className="preview-greeting"><p>YOUR WEEK AT A GLANCE</p><h2>Good morning, Alex.</h2><span>Here’s what’s coming up.</span></div>
        <div className="preview-actions"><span><ScanLine size={16}/> Scan receipt</span><span>＋ New gig</span></div>
        <div className="preview-stat"><div><span>Upcoming fees</span><strong>€1,850</strong></div><div><span>Completed work</span><strong>12 days</strong></div></div>
        <div className="preview-section"><div className="preview-section-title">Next on your calendar <ChevronRight size={14}/></div><div className="preview-event"><span className="preview-date">24<small>OCT</small></span><div><strong>Evening concert</strong><span>Concert hall · 19:30</span></div><span className="preview-status">Confirmed</span></div><div className="preview-event"><span className="preview-date">26<small>OCT</small></span><div><strong>Studio session</strong><span>Recording · 10:00</span></div><span className="preview-status">Confirmed</span></div></div>
        <div className="preview-invoice"><FileText size={17}/><div><strong>Invoice ready to review</strong><small>Studio session · €450</small></div><ChevronRight size={16}/></div>
      </div>
    </div>
    <div className="landing-preview-float"><span className="preview-float-icon"><Check size={20}/></span><div><strong>Receipt ready to review</strong><small>Amount, date & supplier</small></div></div>
    <p className="landing-preview-note">Product illustration · example data</p>
  </div>
}

export default function LandingPage() {
  return <main className="amida-landing">
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify({'@context':'https://schema.org','@type':'SoftwareApplication',name:'Amida',applicationCategory:'BusinessApplication',operatingSystem:'Web',url:'https://amida.babalisk.com',description:'Gigs, invoices, receipts and calendar for working musicians.'})}}/>
    <header className="landing-header"><div className="landing-container landing-header-inner"><Link href="/" className="landing-brand" aria-label="Amida home"><img src="/amida-wordmark-dark.svg" alt="" width="104" height="26" /></Link><nav aria-label="Main navigation" className="landing-nav"><a className="landing-nav-features" href="#features">Features</a><a href="#pricing">Pricing</a></nav><div className="landing-nav-actions"><Link href="/login" className="landing-login">Log in</Link><Link href="/signup" className="landing-button landing-button-small">Get started <ArrowUpRight size={15}/></Link></div></div></header>
    <section className="landing-container landing-hero">
      <div className="landing-hero-copy"><span className="landing-eyebrow"><span className="landing-dot"/> BUILT FOR WORKING MUSICIANS</span><h1>More music.<br/><em>Less admin.</em></h1><p>One calm workspace for your gigs, invoices, receipts and calendar. Spend more time making music and less time managing it.</p><div className="landing-hero-actions"><Link href="/signup" className="landing-button">Start for free <ArrowRight size={19}/></Link><a href="#features" className="landing-text-link">See how it works <ChevronRight size={18}/></a></div><div className="landing-hero-assurance"><Check size={14}/> Free plan available <span>·</span> Upgrade when you need more</div></div>
      <ProductPreview/>
    </section>
    <div className="landing-strip"><div className="landing-container landing-strip-inner"><span><Music2 size={17}/> Gigs & rehearsals</span><span><FileText size={17}/> Invoices</span><span><ScanLine size={17}/> Smart Import</span><span><CalendarDays size={17}/> Calendar sync</span></div></div>
    <section className="landing-container landing-features" id="features"><div className="landing-section-heading"><span className="landing-eyebrow">YOUR CAREER, IN ONE PLACE</span><h2>From the first call<br className="landing-desktop-break"/> to the final invoice.</h2><p>Everything you need to stay on top of the work you love.</p></div><div className="landing-feature-grid">{features.map(f=><article key={f.index} className="landing-feature"><div className="landing-feature-top"><span className="landing-feature-icon"><f.icon size={24}/></span><span>{f.index}</span></div><h3>{f.title}</h3><p>{f.text}</p></article>)}</div></section>
    <section className="landing-container landing-team-section"><div className="landing-team"><div><span className="landing-eyebrow"><Sparkles size={15}/> AMIDA BUSINESS</span><h2>Work together.<br/>Stay organized.</h2><p>For ensembles, collectives and music businesses. Keep shared clients, invoices and receipts organized with team access and personal views.</p><a href="#pricing" className="landing-button landing-button-light">Explore Business <ArrowRight size={18}/></a></div><div className="landing-team-art" aria-hidden="true"><div className="team-orbit team-orbit-one"/><div className="team-orbit team-orbit-two"/><span className="team-avatar team-avatar-a">AM</span><span className="team-avatar team-avatar-b">JL</span><span className="team-avatar team-avatar-c">SK</span><div className="team-center"><Users size={32}/><span>One workspace</span></div></div></div></section>
    <section className="landing-container landing-pricing" id="pricing"><div className="landing-section-heading landing-centered"><span className="landing-eyebrow">SIMPLE PRICING</span><h2>Start free. Grow on your terms.</h2><p>Choose the plan that fits the way you work.</p></div><PricingSection/></section>
    <section className="landing-final"><div className="landing-container"><span className="landing-eyebrow">MAKE SPACE FOR YOUR MUSIC</span><h2>Ready for a quieter<br/>working day?</h2><p>Your gigs, your finances, your music career. All in Amida.</p><Link href="/signup" className="landing-button">Start for free <ArrowRight size={19}/></Link></div></section>
    <footer className="landing-footer"><div className="landing-container landing-footer-inner"><div><Link href="/" className="landing-brand" aria-label="Amida home"><img src="/amida-wordmark-dark.svg" alt="" width="104" height="26" /></Link><p>Made for the work behind the music.</p></div><nav aria-label="Footer navigation"><Link href="/blog">Blog</Link><Link href="/founding-members">Founding Members</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link></nav><small>© {new Date().getFullYear()} Amida</small></div></footer>
  </main>
}

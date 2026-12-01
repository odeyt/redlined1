/**
 * TestimonialSection — Kevin Lewis's customer testimonial, placed directly
 * above PricingSection on the landing page. Kevin is a paying Solo-plan
 * customer (one-person shop, Seymour, CT) who sent this in by email on
 * 2026-12-01 in reply to a testimonial request; punctuation was lightly
 * cleaned, wording preserved. Styled to match DemoVideoSection, the section
 * directly above it: dark background, red eyebrow, centered content.
 */
export function TestimonialSection() {
  return (
    <section
      id="testimonial"
      aria-label="Customer testimonial"
      style={{
        background: '#0d0d10',
        borderTop: '1px solid rgba(255,255,255,0.06)',
        borderBottom: '1px solid rgba(255,255,255,0.06)',
        padding: '56px clamp(16px,5vw,48px)',
      }}
    >
      <div style={{ maxWidth: 880, margin: '0 auto', textAlign: 'center' }}>
        <p
          style={{
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
            color: '#ff6060',
            margin: '0 0 14px',
          }}
        >
          From a RedlineD1 customer
        </p>
        <blockquote style={{ margin: 0 }}>
          <p
            style={{
              fontSize: 'clamp(20px,3vw,28px)',
              fontWeight: 600,
              color: '#fff',
              letterSpacing: '-0.01em',
              lineHeight: 1.45,
              margin: '0 0 24px',
            }}
          >
            &ldquo;I started my small shop and was looking for a shop management system and I
            found Redline. So far not only has it been affordable for a small one-guy shop,
            but the support has been great — they even made some changes for me when I asked,
            to help my life be easier. Would definitely recommend them to anyone.&rdquo;
          </p>
          <footer
            style={{
              fontSize: 15,
              color: 'rgba(255,255,255,0.6)',
              lineHeight: 1.55,
            }}
          >
            — Kevin Lewis, one-person shop owner, Seymour, CT
          </footer>
        </blockquote>
      </div>
    </section>
  );
}

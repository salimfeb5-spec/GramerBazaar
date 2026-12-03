export type InformationSection = { heading: string; paragraphs: string[] };
export type InformationPage = { title: string; description: string; intro: string; sections: InformationSection[] };

export const informationPages: Record<string, InformationPage> = {
  about: {
    title: "About Us",
    description: "Learn about GramerBazaar, a marketplace connecting independent sellers and shoppers across Bangladesh.",
    intro: "Discover independent sellers and meaningful finds from a growing marketplace.",
    sections: [
      { heading: "Our Story", paragraphs: ["GramerBazaar — “the village market” — was created to connect local businesses, home-based sellers and artisans with customers across Bangladesh, from Dhaka to every district. Our goal is to provide a marketplace where people can discover quality products, support small businesses, and enjoy a secure shopping experience."] },
      { heading: "Our Mission", paragraphs: ["To empower local vendors and create a convenient online shopping destination that benefits both sellers and customers."] },
      { heading: "Why Choose Us", paragraphs: ["Trusted Vendors: Discover independent sellers whose applications are reviewed for marketplace approval. Secure Payments: Available card payments are processed through Stripe when configured.", "Order Tracking: Follow shipment information supplied by the vendor. Responsive Customer Support: Contact our team for help with marketplace questions.", "Growing Product Selection: Explore a range of listings from different sellers. Vendor Empowerment: Seller tools help businesses manage products and orders."] },
      { heading: "Our Commitment", paragraphs: ["We aim to support customer satisfaction, marketplace fairness, data security, transparent policies and continuous innovation. Product availability and fulfillment are managed by individual vendors."] }
    ]
  },
  terms: {
    title: "Terms & Conditions", description: "Read the terms governing use of the GramerBazaar marketplace.", intro: "These terms describe responsibilities when using the marketplace.",
    sections: [
      { heading: "Using your account", paragraphs: ["You are responsible for providing accurate information, protecting your login credentials, and activity performed through your account. Notify support promptly if you suspect unauthorized access."] },
      { heading: "User and vendor responsibilities", paragraphs: ["Users must comply with applicable law and avoid fraud, harassment, unauthorized access, misleading statements and infringement. Vendors are responsible for accurate listings, inventory, fulfillment, and applicable obligations for their products."] },
      { heading: "Listings and intellectual property", paragraphs: ["Listings are provided by vendors and may change or become unavailable. Do not copy, upload, or use content that you do not have the right to use. Marketplace names, branding and other content remain subject to applicable intellectual-property rights."] },
      { heading: "Payments and cancellations", paragraphs: ["Available payment methods and order totals are presented at checkout. Payment providers may perform authorization and processing. Contact support promptly about cancellation requests; cancellation is not guaranteed after processing or shipment."] },
      { heading: "Suspension and termination", paragraphs: ["Accounts or listings may be restricted when necessary to address suspected violations, security issues or applicable legal requirements. Contact support to raise a question about an account restriction."] },
      { heading: "Disputes and liability", paragraphs: ["Contact support first with order or account disputes. Rights and remedies under applicable law remain unaffected. To the extent permitted by law, liability may be limited for indirect or consequential losses; nothing here excludes liability that cannot legally be excluded."] },
      { heading: "Changes", paragraphs: ["Marketplace terms may be updated as the service changes. Review this page before using the marketplace. Questions about these terms can be sent to support."] }
    ]
  },
  privacy: {
    title: "Privacy Policy", description: "Learn how GramerBazaar handles account, order and support information.", intro: "Your privacy matters when you shop or sell with us.",
    sections: [
      { heading: "Information we collect", paragraphs: ["Information may include your name, email, phone number, shipping address, account details, orders, messages and information you submit to support. Payment details are handled by the relevant payment provider rather than entered into our marketplace database."] },
      { heading: "How information is used", paragraphs: ["Information supports account access, order processing, customer support, fraud prevention, security, notifications and platform operation. First-party visitor analytics (stored only by GramerBazaar, unless you decline them in cookie settings or your browser sends Global Privacy Control / Do Not Track) help us understand site use, traffic sources and conversions. Marketing emails, cart reminders and browser notifications are sent only with your permission, and every marketing email has an unsubscribe link."] },
      { heading: "Service providers and vendors", paragraphs: ["Relevant order information is shared with vendors fulfilling your order. Stripe processes supported card payments; configured email and authentication providers help deliver messages and sign-ins. Google Analytics is not currently used by this implementation."] },
      { heading: "Facebook and Instagram", paragraphs: ["GramerBazaar publishes marketing posts to its own Facebook Page and Instagram Business account. A marketplace administrator connects those accounts through Meta Login; we store the administrator's Meta user ID, the Page and Instagram account IDs and names, and access tokens, which are encrypted at rest. We do not read, store or publish content for shoppers, vendors or affiliates through Meta, and we do not collect Facebook or Instagram profile data from shoppers.", "When someone opens a marketing link from a post, we record a click with a truncated, hashed visitor identifier and, if they later buy, link the order to that post for reporting. Aggregated post statistics such as reach, views and engagement counts are received from Meta for our own posts.", "You can remove GramerBazaar in your Facebook or Instagram settings under Apps and Websites; this immediately disconnects our access. To have the Meta data we hold deleted, follow the steps on our Data Deletion page (/data-deletion) or contact support."] },
      { heading: "Security and retention", paragraphs: ["We use technical and organizational measures intended to protect information, but no system can promise absolute security. Information may be retained as needed for operations, records, disputes and applicable law."] },
      { heading: "Your choices", paragraphs: ["You can update profile information in your account and manage optional analytics consent on the Cookie Policy page. Contact support to request account deletion or discuss marketing preferences; requests may be subject to verification and record-retention obligations."] }
    ]
  },
  cookies: {
    title: "Cookie Policy", description: "Learn about cookies, browser storage and optional analytics on GramerBazaar.", intro: "Understand how browser storage helps the marketplace work.",
    sections: [
      { heading: "Essential and security storage", paragraphs: ["Authentication and security mechanisms support sign-in and protect account access. Disabling essential browser storage may prevent parts of the site from working."] },
      { heading: "Preferences and guest cart", paragraphs: ["Browser storage can remember guest cart items and a guest theme preference. A signed-in user's theme preference is stored with their account."] },
      { heading: "Affiliate referral storage", paragraphs: ["Following a participating affiliate's link stores a signed first-party referral cookie for up to 90 days (30 days by default). The marketplace records the affiliate, link and click time and may associate that record with qualifying items in an order placed before the cookie expires. You can remove the cookie by clearing cookies in your browser; this does not remove previously recorded clicks or order referrals. Approved affiliate earnings are paid through Stripe after the delivery hold."] },
      { heading: "First-party analytics", paragraphs: ["Unless you choose \"Necessary only\" (or your browser sends Global Privacy Control / Do Not Track), a random browser identifier cookie (mub_vid, 1 year) lets GramerBazaar count visits, pages and products viewed, cart and checkout steps, completed orders, and the traffic source of each visit (for example Facebook, Instagram, TikTok, Google or direct, based on the referring site or campaign tags). This data stays in the GramerBazaar database; no Google Analytics or Facebook Pixel is used. If you are signed in, activity is linked to your account to build features like cart reminders. Declining removes the identifier and stops future tracking; earlier records remain."] },
      { heading: "Marketing and notifications", paragraphs: ["Marketing features (offers, notification prompts) are used only if you accept them. Browser notifications are sent only after you allow them in your browser; you can turn them off at any time in your browser settings or in Account → Notifications. Marketing emails can be stopped with the unsubscribe link in any email or in Account → Marketing preferences."] },
      { heading: "Manage your settings", paragraphs: ["Use the control below to change your cookie choices. Your browser can also clear or block cookies and local storage, which may affect sign-in and saved preferences."] }
    ]
  },
  billing: {
    title: "Billing Policy", description: "Understand checkout, payments, billing questions and vendor payouts.", intro: "A clear guide to billing on the marketplace.",
    sections: [
      { heading: "Payment methods and authorization", paragraphs: ["Checkout offers cash on delivery and, when configured and available, card payment through Stripe. Stripe may authorize or decline a payment; an order is not confirmed as paid until the payment status is updated."] },
      { heading: "Order totals and failed payments", paragraphs: ["Review the displayed subtotal, shipping, tax and total before placing an order. If a payment fails, check your payment details or contact your payment provider before retrying."] },
      { heading: "Refunds and billing disputes", paragraphs: ["Approved refunds are processed through the applicable payment workflow. Timing depends on the payment provider and financial institution; a fixed processing time is not guaranteed. Contact support with your order number about a billing dispute."] },
      { heading: "Vendor payments", paragraphs: ["Eligible Stripe vendor transfers are subject to delivery acceptance, the dispute and return windows, connected-account requirements and any open case. Cash-on-delivery collection and payouts are not automated by Stripe."] }
    ]
  },
  returns: {
    title: "Refund & Return Policy", description: "Learn how to request a return or replacement on GramerBazaar.", intro: "If something is wrong with an order, we can help you start a request.",
    sections: [
      { heading: "Return window", paragraphs: ["The current online return and replacement workflow is available for seven days after delivery is accepted and the return window begins. Your order page shows the deadline. Contact support if you cannot submit a request or need assistance."] },
      { heading: "Requesting a return", paragraphs: ["Sign in, open your order and choose the item and reason. Reasons include damaged, defective, incorrect or not-as-described products. Provide relevant details and evidence when requested; requests are reviewed rather than automatically approved."] },
      { heading: "Eligibility and shipping", paragraphs: ["Eligibility and return shipping responsibility depend on the reason and review of the request. Contact support about personalized items, opened consumables or other special circumstances before sending anything back."] },
      { heading: "Refunds", paragraphs: ["The amount and method depend on the outcome and payment method. Refund timing varies by provider and bank; no fixed processing time is guaranteed. You can follow your case in the Return Center."] }
    ]
  },
  shipping: {
    title: "Shipping Policy", description: "Understand vendor fulfillment and order tracking on GramerBazaar.", intro: "Shipping arrangements and availability can vary by seller and product.",
    sections: [
      { heading: "Order processing and shipping methods", paragraphs: ["Vendors prepare and ship their products. Processing times and services depend on the seller, item and destination. Expedited shipping and fixed processing times are not guaranteed; review listing details and contact support with questions."] },
      { heading: "Shipping costs", paragraphs: ["Listings may disclose whether shipping is included. Review the amount shown at checkout before placing your order."] },
      { heading: "Tracking and delivery", paragraphs: ["When a vendor supplies tracking information, it appears in your order details, with a carrier link where available. Carrier updates and delivery estimates may change."] },
      { heading: "Delays or missing packages", paragraphs: ["Check the carrier information and your order details first. If a package is delayed, missing or appears delivered but cannot be found, contact support or use the available delivery-dispute action on your order."] }
    ]
  },
  affiliate: {
    title: "Affiliate Program", description: "Learn about affiliate inquiries for GramerBazaar.", intro: "Interested in working with GramerBazaar?",
    sections: [{ heading: "Business inquiries", paragraphs: ["Affiliate links and qualifying order attribution are available. Approved affiliate earnings are paid through Stripe. For partnership inquiries, contact business@gramerbazaar.com."] }]
  },
  help: {
    title: "Help Center", description: "Find help with orders, returns, payments, accounts and selling on GramerBazaar.", intro: "Find practical guidance for shopping and selling.",
    sections: [
      { heading: "Orders", paragraphs: ["Sign in and open Your orders to see order details and current status. Select View order details for more information and available actions.", "For an issue with an order, include its order number in your support request. Contact support promptly if you need to discuss cancellation."] },
      { heading: "Returns", paragraphs: ["Open an eligible delivered order to request a return or replacement during its displayed return window. Choose the item and reason and provide the requested details.", "Follow case updates in the Return Center. Review the Refund & Return Policy for the current window and eligibility information."] },
      { heading: "Tracking", paragraphs: ["Open Your orders to find shipment information and any carrier tracking links provided by the vendor. Tracking may not appear until the seller provides it.", "If a shipment is delayed or missing, check the carrier information and contact support or use an available delivery-dispute action."] },
      { heading: "Payments", paragraphs: ["Review your order status and checkout total. Available payment methods are shown during checkout.", "For failed card payments, check the payment details and contact your bank or payment provider. For billing concerns, send support your order number without including card details."] },
      { heading: "Account Management", paragraphs: ["Update your profile and addresses from your account. Use password recovery from the sign-in page if necessary.", "Keep your credentials private and contact support promptly if you suspect someone has accessed your account."] },
      { heading: "Vendor Support", paragraphs: ["Sellers can manage listings and orders in the vendor dashboard. Review product details and inventory before submitting a listing.", "Contact vendors@gramerbazaar.com or submit a support request about your vendor account, orders or fulfillment."] },
      { heading: "Technical Support", paragraphs: ["Describe the page, device and issue in a support request, including steps to reproduce it. Attach a relevant screenshot if helpful.", "Do not include passwords or payment-card details. You can check the status of signed-in requests from My support tickets."] }
    ]
  },
  faq: {
    title: "Frequently Asked Questions", description: "Answers about accounts, orders, returns, shipping, payments and selling.", intro: "Quick answers to common marketplace questions.",
    sections: [
      { heading: "How do I create an account?", paragraphs: ["Choose Register and complete the account form. Follow the email verification instructions if required."] },
      { heading: "How do I sign in?", paragraphs: ["Use the login page with your credentials or an available social sign-in provider."] },
      { heading: "How do I reset my password?", paragraphs: ["Choose Forgot password on the login page and follow the instructions sent to your email."] },
      { heading: "How do I protect my account?", paragraphs: ["Use a strong password, keep it private and contact support if you suspect unauthorized access."] },
      { heading: "How do I place an order?", paragraphs: ["Add available products to your bag, sign in and complete checkout. Review your address and total before submitting."] },
      { heading: "Where can I see my orders?", paragraphs: ["Sign in and open Your orders for order details, status and available actions."] },
      { heading: "Can I cancel an order?", paragraphs: ["Contact support promptly. Cancellation depends on the order's processing and shipment status."] },
      { heading: "How do I track a shipment?", paragraphs: ["Open your order to view tracking information and carrier links when the vendor has supplied them."] },
      { heading: "Why is tracking not available?", paragraphs: ["The vendor may not have supplied a tracking number yet. Contact support if you need help."] },
      { heading: "Who sells the products?", paragraphs: ["Products are offered by independent vendors. Visit a vendor's store to see its available listings."] },
      { heading: "What payment methods are available?", paragraphs: ["Checkout offers cash on delivery and, where configured and available, Stripe card payments."] },
      { heading: "Why did my payment fail?", paragraphs: ["A payment provider or bank may decline an authorization. Check your details and contact the provider or support."] },
      { heading: "How do I request a return?", paragraphs: ["Open an eligible delivered order and submit a return request during the displayed return window."] },
      { heading: "How long is the return window?", paragraphs: ["The online workflow currently provides seven days after delivery acceptance, as shown on the order."] },
      { heading: "When will I receive a refund?", paragraphs: ["After approval and processing, timing depends on the payment provider and your financial institution."] },
      { heading: "How much is shipping?", paragraphs: ["Review the product's shipping disclosure and the amount shown at checkout before placing an order."] },
      { heading: "Can I choose expedited shipping?", paragraphs: ["Shipping services vary by vendor. Expedited delivery is not guaranteed; contact support for details."] },
      { heading: "Can I use a coupon?", paragraphs: ["Coupon availability depends on the marketplace's current checkout capabilities and offers. Contact support about a specific promotion."] },
      { heading: "Where are my notifications?", paragraphs: ["Signed-in users can open notifications from their account or vendor dashboard."] },
      { heading: "How do I become a vendor?", paragraphs: ["Visit the seller registration page and submit your application for review."] }
    ]
  }
};

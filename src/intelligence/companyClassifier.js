/**
 * CareerOS — Company Size Classifier
 * Classifies employers into: 'MNC / Enterprise', 'Mid-size', 'Startup', or 'Unknown'.
 * Never fabricates company-size classifications for unrecognized employers.
 */

export const COMPANY_SIZES = {
  MNC: 'MNC / Enterprise',
  MID_SIZE: 'Mid-size',
  STARTUP: 'Startup',
  UNKNOWN: 'Unknown'
};

const MNC_ENTERPRISE_NAMES = new Set([
  'tcs', 'tata consultancy services', 'infosys', 'wipro', 'hcl', 'hcltech', 'hcl technologies',
  'tech mahindra', 'cognizant', 'accenture', 'capgemini', 'ibm', 'microsoft', 'google', 'alphabet',
  'amazon', 'aws', 'oracle', 'sap', 'cisco', 'adobe', 'salesforce', 'dell', 'hp', 'hpe', 'intel',
  'qualcomm', 'nvidia', 'amd', 'broadcom', 'jpmorgan', 'jpmorgan chase', 'goldman sachs',
  'morgan stanley', 'wells fargo', 'citibank', 'citi', 'barclays', 'hsbc', 'deutsche bank',
  'walmart', 'target', 'flipkart', 'paypal', 'visa', 'mastercard', 'american express', 'amex',
  'intuit', 'atlassian', 'servicenow', 'datadog', 'snowflake', 'gitlab', 'uber', 'siemens',
  'bosch', 'robert bosch', 'ericsson', 'nokia', 'samsung', 'lg', 'deloitte', 'ey', 'pwc', 'kpmg',
  'zoho', 'freshworks', 'swiggy', 'zomato', 'phonepe', 'paytm', 'razorpay', 'cred', 'meesho',
  'nasdaq', 'hgs', 'hinduja global solutions', 'honeywell', 'ge', 'general electric', 'philips',
  'schneider electric', 'abb', 'airbus', 'boeing', 'mercedes-benz', 'bmw', 'volkswagen', 'sony',
  'rakuten', 'mercari', 'shopify', 'stripe', 'twilio', 'cloudflare', 'mongodb', 'elastic', 'okta',
  'palantir', 'autodesk', 'vmware', 'broadcom', 'redhat', 'red hat', 'canonical', 'suse', 'netflix'
]);

const MID_SIZE_NAMES = new Set([
  'thoughtworks', 'hashedin', 'nagarro', 'persistent', 'persistent systems', 'mphasis',
  'ltimindtree', 'lti', 'mindtree', 'coforge', 'birlasoft', 'sonata software', 'cyient', 'kpit',
  'happiest minds', 'publicis sapient', 'epam', 'globant', 'browserstack', 'postman', 'chargebee',
  'clevertap', 'druva', 'moengage', 'gupshup', 'darwinbox', 'zenoti', 'icertis', 'innovaccer',
  'zeta', 'juspay', 'groww', 'zerodha', 'urban company', 'nykaa', 'lenskart', 'cars24', 'spinny',
  'ametek', 'light & wonder', 'mygate', 'sutherland', 'hexaware', 'zensar', 'mastek', 'kpit'
]);

const STARTUP_SIGNAL_REGEX = /\b(seed[\s-]stage|pre[\s-]seed|series\s+[abc]|early[\s-]stage\s+startup|y\s*combinator|yc\s+backed|stealth\s+startup|founding\s+engineer|fast[\s-]growing\s+startup)\b/i;
const ENTERPRISE_SIGNAL_REGEX = /\b(fortune\s*500|multinational|global\s+enterprise|nyse:|nasdaq:|publicly\s+traded)\b/i;

const classificationCache = new Map();

export function classifyCompanySize(companyName = '', description = '', source = '') {
  const cleanName = String(companyName || '').trim();
  const norm = cleanName
    .toLowerCase()
    .replace(/\b(inc|ltd|llc|corp|corporation|pvt|private|limited|technologies|solutions|india)\b\.?/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!norm || norm === 'external employer' || norm === 'unknown' || norm === 'unspecified employer') {
    return COMPANY_SIZES.UNKNOWN;
  }

  if (classificationCache.has(norm)) {
    return classificationCache.get(norm);
  }

  let result = COMPANY_SIZES.UNKNOWN;
  const fullLower = cleanName.toLowerCase();

  for (const mnc of MNC_ENTERPRISE_NAMES) {
    if (norm === mnc || fullLower === mnc || norm.startsWith(`${mnc} `) || fullLower.includes(` ${mnc} `)) {
      result = COMPANY_SIZES.MNC;
      break;
    }
  }

  if (result === COMPANY_SIZES.UNKNOWN) {
    for (const mid of MID_SIZE_NAMES) {
      if (norm === mid || fullLower === mid || norm.startsWith(`${mid} `)) {
        result = COMPANY_SIZES.MID_SIZE;
        break;
      }
    }
  }

  if (result === COMPANY_SIZES.UNKNOWN) {
    const combinedDesc = String(description || '');
    const srcLower = String(source || '').toLowerCase();
    if (ENTERPRISE_SIGNAL_REGEX.test(combinedDesc)) {
      result = COMPANY_SIZES.MNC;
    } else if (srcLower === 'yc_waas' || STARTUP_SIGNAL_REGEX.test(combinedDesc)) {
      result = COMPANY_SIZES.STARTUP;
    }
  }

  if (result !== COMPANY_SIZES.UNKNOWN) {
    classificationCache.set(norm, result);
  }
  return result;
}

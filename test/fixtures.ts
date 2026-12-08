import type { CtgStudy } from "../src/trials";

// Hand-written in the shape of ClinicalTrials.gov API v2 responses (only the
// fields TrialLine reads). Names and numbers are invented for tests.
export const diabetesTrialNear: CtgStudy = {
  protocolSection: {
    identificationModule: { nctId: "NCT09000001", briefTitle: "Once-Weekly Oral Pill for Type 2 Diabetes" },
    statusModule: { overallStatus: "RECRUITING" },
    designModule: { phases: ["PHASE2", "PHASE3"] },
    conditionsModule: { conditions: ["Type 2 Diabetes"] },
    eligibilityModule: {
      eligibilityCriteria:
        "Inclusion Criteria:\n\n* Diagnosed with type 2 diabetes at least 6 months before screening\n* HbA1c between 7.0% and 10.5%\n* Body mass index 25 or higher\n* Stable metformin dose for 3 months\n\nExclusion Criteria:\n\n* Type 1 diabetes\n* Pregnancy or breastfeeding\n* Kidney disease stage 4 or 5",
      minimumAge: "18 Years",
      maximumAge: "75 Years",
      sex: "ALL",
      healthyVolunteers: false,
    },
    contactsLocationsModule: {
      centralContacts: [{ name: "Study Desk", role: "CONTACT", phone: "800-555-0100", email: "desk@example.org" }],
      locations: [
        {
          facility: "Far Away Clinic",
          status: "RECRUITING",
          city: "Dallas",
          state: "Texas",
          country: "United States",
          geoPoint: { lat: 32.7767, lon: -96.797 },
        },
        {
          facility: "Austin Research Center",
          status: "RECRUITING",
          city: "Austin",
          state: "Texas",
          country: "United States",
          contacts: [{ name: "Jane Doe", role: "CONTACT", phone: "512-555-0199" }],
          geoPoint: { lat: 30.2849, lon: -97.7341 },
        },
        {
          facility: "Closed Site",
          status: "COMPLETED",
          city: "Austin",
          state: "Texas",
          country: "United States",
          geoPoint: { lat: 30.2672, lon: -97.7431 },
        },
      ],
    },
  },
};

export const womenOnlyTrial: CtgStudy = {
  protocolSection: {
    identificationModule: { nctId: "NCT09000002", briefTitle: "Exercise Program After Gestational Diabetes" },
    statusModule: { overallStatus: "RECRUITING" },
    designModule: { phases: ["NA"] },
    eligibilityModule: {
      eligibilityCriteria: "Inclusion Criteria:\n- Gestational diabetes in the last 5 years\n- Can walk 20 minutes",
      minimumAge: "18 Years",
      maximumAge: "45 Years",
      sex: "FEMALE",
      healthyVolunteers: false,
    },
    contactsLocationsModule: {
      locations: [
        {
          facility: "Round Rock Women's Health",
          status: "RECRUITING",
          city: "Round Rock",
          state: "Texas",
          country: "United States",
          contacts: [{ name: "Study Nurse", phone: "512-555-0142", phoneExt: "12" }],
          geoPoint: { lat: 30.5083, lon: -97.6789 },
        },
      ],
    },
  },
};

export const AUSTIN = { lat: 30.2672, lon: -97.7431 };

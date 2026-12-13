// Curated resource directory.
// Every phone number below was read from the organisation's own page on 2026-12-13.
// The model may only select ids from this list, so it cannot invent a contact.
// Portals are linked rather than phoned, because a portal address is stable and a desk number is not.

export const VERIFIED_ON = "2026-12-13";

export const RESOURCES = [
  {
    id: "erss-112",
    name: "Emergency Response Support System (ERSS)",
    org: "Ministry of Home Affairs, Government of India",
    kind: "helpline",
    phone: "112",
    covers: "Police, fire and ambulance on one pan-India number",
    tags: ["all", "violence", "medical", "road_accident", "fire", "flood", "missing_person", "building_collapse", "public_safety"],
    url: "https://112.gov.in/",
    source: "https://112.gov.in/",
    note: "One number for police, fire and medical emergencies anywhere in India. On a smartphone, pressing the power button three times starts a panic call; the ERC receives your location."
  },
  {
    id: "ndma-1078",
    name: "NDMA control room helpline",
    org: "National Disaster Management Authority, Ministry of Home Affairs",
    kind: "helpline",
    phone: "011-1078",
    covers: "Control-room helpline printed on the Ministry of Home Affairs page, listed as \"Helpline: 011 1078\"",
    tags: ["flood", "cyclone", "earthquake", "landslide", "heatwave", "building_collapse", "disaster"],
    url: "https://www.ndmindia.mha.gov.in/ndmi/contact-us",
    source: "https://www.ndmindia.mha.gov.in/ndmi/contact-us",
    note: "NDMA's helpline as published on the MHA disaster management contact page. State Emergency Operations Centres are reached through the district administration."
  },
  {
    id: "mha-dm-control-room",
    name: "National Emergency Response Centre, Disaster Management Division",
    org: "Ministry of Home Affairs, Government of India",
    kind: "helpline",
    phone: "011-23438252",
    alt_phone: "011-23438253",
    covers: "Central disaster management control room",
    tags: ["flood", "cyclone", "earthquake", "landslide", "disaster"],
    url: "https://www.ndmindia.mha.gov.in/ndmi/contact-us",
    source: "https://www.ndmindia.mha.gov.in/ndmi/contact-us",
    note: "MHA's disaster management control room in New Delhi. Use it to escalate a disaster that crosses districts, or when a state control room is unreachable."
  },
  {
    id: "ndrf",
    name: "NDRF helpline",
    org: "National Disaster Response Force",
    kind: "helpline",
    phone: "+91-9711077372",
    covers: "Flood, collapse and landslide rescue teams",
    tags: ["flood", "earthquake", "building_collapse", "landslide", "cyclone"],
    url: "https://ndrf.gov.in/",
    source: "https://ndrf.gov.in/",
    note: "The helpline printed on NDRF's own homepage. NDRF deploys on a state government's request, so the district control room is usually the faster route."
  },
  {
    id: "child-1098",
    name: "Child Helpline 1098",
    org: "Mission Vatsalya, Ministry of Women and Child Development",
    kind: "helpline",
    phone: "1098",
    covers: "Children in danger, child labour, missing or separated children",
    tags: ["missing_person", "child", "violence", "flood", "public_safety"],
    url: "https://wcd.gov.in/child/child-helpline",
    source: "https://wcd.gov.in/child/child-helpline",
    note: "Round-the-clock child helpline run with the state Child Protection Units and integrated with 112."
  },
  {
    id: "elder-14567",
    name: "Elderline 14567",
    org: "Department of Social Justice and Empowerment, Government of India",
    kind: "helpline",
    phone: "14567",
    covers: "Senior citizens needing help, rescue or intervention",
    tags: ["elderly", "medical", "public_safety", "flood"],
    url: "https://scw.dosje.gov.in/elderline",
    source: "https://scw.dosje.gov.in/elderline",
    note: "Toll-free national helpline for senior citizens, 8 AM to 8 PM, all days."
  },
  {
    id: "telemanas-14416",
    name: "Tele-MANAS 14416",
    org: "Ministry of Health and Family Welfare, Government of India",
    kind: "helpline",
    phone: "14416",
    covers: "Mental health support and counselling",
    tags: ["mental_health", "disaster", "violence", "other"],
    url: "https://telemanas.mohfw.gov.in/",
    source: "https://telemanas.mohfw.gov.in/",
    note: "National mental health helpline. Also 1-800-891-4416."
  },
  {
    id: "redcross",
    name: "Indian Red Cross Society",
    org: "Indian Red Cross Society (national headquarters)",
    kind: "organisation",
    phone: "+91-11-23716441",
    covers: "Relief, first aid and disaster response through state branches",
    tags: ["flood", "cyclone", "earthquake", "disaster", "food_shortage"],
    url: "https://www.indianredcross.org/",
    source: "https://www.indianredcross.org/",
    note: "National headquarters switchboard as printed on the society's site. District branches run local relief; ask for the district branch of the affected area."
  },
  {
    id: "imd",
    name: "India Meteorological Department warnings",
    org: "Ministry of Earth Sciences, Government of India",
    kind: "portal",
    covers: "Cyclone, heavy rain, heatwave and thunderstorm warnings",
    tags: ["flood", "cyclone", "heatwave", "landslide", "disaster"],
    url: "https://mausam.imd.gov.in/",
    source: "https://mausam.imd.gov.in/",
    note: "Official warnings and district forecasts. Check the colour-coded warning for the district before moving people."
  },
  {
    id: "cwc-flood",
    name: "Central Water Commission flood forecast",
    org: "Central Water Commission, Government of India",
    kind: "portal",
    covers: "River level forecasts and flood warnings",
    tags: ["flood", "cyclone"],
    url: "https://ffs.india-water.gov.in/",
    source: "https://ffs.india-water.gov.in/",
    note: "Station-wise forecast levels for rivers. Useful for telling whether water is still rising upstream."
  },
  {
    id: "ncs-earthquake",
    name: "National Center for Seismology",
    org: "Ministry of Earth Sciences, Government of India",
    kind: "portal",
    covers: "Earthquake location, magnitude and aftershock reports",
    tags: ["earthquake", "building_collapse"],
    url: "https://seismo.gov.in/",
    source: "https://seismo.gov.in/",
    note: "Official earthquake catalogue. A report of shaking is not an earthquake until it appears here or is felt widely."
  },
  {
    id: "mission-vatsalya",
    name: "Mission Vatsalya portal",
    org: "Ministry of Women and Child Development",
    kind: "portal",
    covers: "Missing and separated children, child protection units",
    tags: ["missing_person", "child"],
    url: "https://missionvatsalya.wcd.gov.in/",
    source: "https://missionvatsalya.wcd.gov.in/",
    note: "The missing-child tracking service now runs inside the Mission Vatsalya portal. A police complaint (112 or the local station) still has to be filed."
  },
  {
    id: "ndma",
    name: "NDMA do's and don'ts by hazard",
    org: "National Disaster Management Authority",
    kind: "portal",
    covers: "Official safety guidance for flood, cyclone, earthquake, heatwave, fire and more",
    tags: ["flood", "cyclone", "earthquake", "heatwave", "landslide", "fire", "disaster"],
    url: "https://ndma.gov.in/",
    source: "https://ndma.gov.in/",
    note: "Short, hazard-by-hazard safety lists published on NDMA's homepage. Good to quote when advising people who will not read a long guide."
  }
];

export const TAG_LABELS = {
  flood: "flood", cyclone: "cyclone", earthquake: "earthquake", landslide: "landslide",
  fire: "fire", road_accident: "road accident", medical: "medical emergency",
  missing_person: "missing person", food_shortage: "food shortage",
  violence: "violence or public safety", heatwave: "heatwave",
  building_collapse: "building collapse", mental_health: "mental health",
  child: "children", elderly: "senior citizens", disaster: "disaster", all: "any emergency"
};

export function directoryForPrompt() {
  return RESOURCES.map((r) => {
    const phone = r.phone ? ` | ${r.phone}` : " | portal only";
    return `- id: ${r.id} | ${r.name} (${r.org})${phone} | covers: ${r.covers} | use for: ${r.tags.join(", ")}`;
  }).join("\n");
}

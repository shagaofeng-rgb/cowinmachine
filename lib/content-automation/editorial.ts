import type { ContentArticle } from "@/types/content-automation";
import { getContentArticleChannel } from "./channel";

// Editorial corrections are keyed to immutable slugs, not a title shared by several independent posts.
const covers = new Map<string, [string, string]>([
  ["technical-brief-planning-zd-89-drilling-tool-zd-89-for-drilling-tool-selection-review-2026-09-19", ["tool-zd-89-163", "ZD-89 tool interfaces: drill, connection, tool"]],
  ["technical-brief-planning-ht500-crawler-drilling-rig-ht500-for-depth-geology-and-access-planning-", ["rig-ht500-152", "HT500 site access: approach, working pad, bore location"]],
  ["technical-brief-planning-zd-20-silent-diesel-generator-system-zd-20-for-fuel-runtime-and-service", ["gen-zd-20-146", "ZD-20 fuel planning: site load, run hours, fuel supply"]],
  ["technical-brief-planning-zd30-screw-air-compressor-zd30-for-compressor-duty-cycle-review-2026-09", ["air-zd30-126", "ZD30 air demand: base load, peak load, duty cycle"]],
  ["technical-brief-planning-ugt-10ql-mobile-light-tower-ugt-10ql-for-coverage-mast-and-placement-pl", ["tower-ugt-10ql-102", "UGT-10QL lighting layout: mast position, beam direction, work area"]],
  ["technical-brief-planning-y24-drilling-tool-y24-for-consumables-inventory-and-replacement-plannin", ["tool-y24-159", "Y24 spares inventory: installed tools, wear rate, lead time"]],
  ["technical-brief-planning-fy680-drilling-rig-fy680-for-depth-geology-and-access-planning-2026-09-", ["rig-fy680-151", "FY680 ground conditions: formation, bore diameter, target depth"]],
  ["technical-brief-planning-zd-30-silent-diesel-generator-system-zd-30-for-backup-power-duty-review", ["gen-zd-30-145", "ZD-30 backup power: priority loads, start sequence, runtime"]],
  ["technical-brief-planning-zd10lv-8-screw-air-compressor-zd10lv-8-for-compressor-duty-cycle-review", ["air-zd10lv-8-123", "ZD10LV-8 operating profile: pressure, air delivery, load pattern"]],
  ["technical-brief-planning-ust1200-solar-surveillance-mobile-light-tower-ust1200-for-coverage-mast", ["tower-ust1200-099", "UST1200 site visibility: field of view, obstructions, lighting zone"]],
  ["technical-brief-planning-yt24-drilling-tool-yt24-for-consumables-inventory-and-replacement-plann", ["tool-yt24-158", "YT24 replacement plan: inspect, match interface, stock spares"]],
  ["technical-brief-planning-fy300-water-well-drilling-rig-fy300-for-depth-geology-and-access-planni", ["rig-fy300-150", "FY300 well planning: well site, ground profile, drilling depth"]],
  ["technical-brief-planning-zd15lv-8-permanent-magnetic-separator-zd15lv-8-for-contaminant-removal-", ["mag-zd15lv-8-124", "ZD15LV-8 separation review: feed material, burden depth, contaminants"]],
  ["technical-brief-planning-ust600l-solar-mobile-light-tower-ust600l-for-coverage-mast-and-placemen", ["tower-ust600l-090", "UST600L lighting hours: sunlight, energy storage, night shift"]],
  ["technical-brief-planning-bf-150kva-silent-diesel-generator-system-bf-150kva-for-temporary-power-", ["gen-bf-150kva-144", "BF-150kVA temporary power: load list, starting load, site supply"]],
  ["technical-brief-zd10lg-8-field-air-supply-planning-2026-08-22", ["air-zd10lg-8-122", "ZD10LG-8 air distribution: air supply, delivery line, tools"]],
  ["top-air-compressor-brands-for-reliable-performance-6b30fd656d", ["air-guide-6b30fd656d", "AIR SYSTEMS supplier review: duty profile, service access, spare parts"]],
  ["discover-the-power-of-our-renowned-air-compressors-464d72b57b", ["air-guide-464d72b57b", "AIR SYSTEMS running costs: demand, energy use, maintenance"]],
]);

const revisions = new Map<string, [string, string]>([
  ["48236daa42", ["Air compressor comparison: sealing and noise", "Check the operating conditions behind published sound levels and ask about routine seal inspection."]],
  ["1e14528ccd", ["Choosing an air compressor supplier for continuous production", "Ask suppliers to address operating stability and energy consumption for your actual working conditions."]],
  ["91535bc367", ["Reducing air compressor downtime with routine inspections", "Include inspection access and service time alongside energy use when comparing equipment."]],
  ["b0c8799485", ["Air compressor selection: flow requirements and technical support", "Take pressure and flow requirements to the supplier and identify the technical support needed at start-up."]],
  ["c1c5279d25", ["Planning air compressor deliveries and export documents", "Confirm parts supply, export paperwork and technical support before agreeing a delivery date."]],
  ["9d60c2943f", ["Workshop compressor sizing and breakdown history", "Review previous breakdowns against pressure and flow requirements before replacing the compressor."]],
  ["a4958586b8", ["Workshop air demand and electricity use", "Compare the operating hours of your tools with the compressor load profile before comparing power costs."]],
  ["a19d1a1c7f", ["Planning workshop air compressor maintenance", "Allow space for inspection and routine service when comparing compressor layouts for a busy workshop."]],
  ["11c22a271e", ["Air compressor output under changing loads", "List continuous and intermittent air users separately to evaluate how compressor output follows demand."]],
  ["1a1e902299", ["Balancing compressor energy costs and service access", "Compare running costs and service requirements together when preparing a compressor shortlist."]],
  ["6ee5a4215b", ["Compressor sealing and workplace noise", "Ask for operating noise data and service instructions for the proposed compressor installation."]],
  ["4204bd24b9", ["Matching compressor controls to air consumption", "Use a shift record to identify peaks and idle periods before selecting compressor controls."]],
  ["3b99ee82c9", ["Specifying compressor pressure and flow", "Record required pressure at the tool and simultaneous flow demand on the same quotation request."]],
  ["5275569b0e", ["Variable-frequency air compressors for industrial loads", "Review the variation in air demand before evaluating a variable-frequency model."]],
  ["e22e80dd50", ["Air compressor export orders and spare parts", "Identify the wear parts, service contacts and documentation to include with an overseas compressor order."]],
  ["6158d765a2", ["Air compressor selection for industrial work sites", "Check the installation space, operating noise requirements and maintenance access at the proposed site."]],
  ["43853bd80f", ["Planning an air compressor procurement schedule", "Include inspection, site preparation and service access in the purchasing schedule."]],
  ["bf99fdaab9", ["Comparing air compressor bids by operating load", "Ask each supplier to price the same demand profile so that control options can be compared on equal terms."]],
]);

export function blogFamilyPath(title: string) {
  return /\bair[ -]compressors?\b/i.test(title) ? "/products/compressed-air-equipment" : "/products";
}

const clean = (text: string) => text.replace(/[\p{Extended_Pictographic}\uFE0F\u200d]/gu, "").replace(/ +\n/g, "\n").trim();

export function presentArticle<T extends Pick<ContentArticle, "slug" | "productFamily" | "title" | "summary" | "updatedAt"> & Partial<ContentArticle>>(item: T): T {
  const result = { ...item };
  const cover = covers.get(item.slug);
  if (cover && (!item.image || item.image.src.startsWith("/images/products/"))) {
    result.image = { src: "/editorial/" + cover[0] + ".webp", alt: cover[1], source: "cowin-machine-authorized", licenseStatus: "authorized" };
  }
  if (getContentArticleChannel(item) === "blog") {
    const revision = revisions.get(item.slug.slice(-10));
    result.title = revision?.[0] ?? (clean(item.title) || item.title);
    result.summary = revision?.[1] ?? clean(item.summary);
    if (item.body) {
      const body = clean(item.body);
      const first = body.split("\n", 1)[0];
      result.body = first.replace(/^#{1,3}\s+/, "") === clean(item.title) ? body.slice(first.length).trimStart() : body;
    }
    if (item.productUrl === "/products") result.productUrl = blogFamilyPath(item.title);
  }
  if ((cover || item.title !== result.title) && Date.parse(result.updatedAt) < Date.parse("2026-12-27T06:39:00Z")) {
    result.updatedAt = "2026-12-27T06:39:00Z";
  }
  return result;
}

import { LocationTimeComparison } from '../types/findly';
import { clampScore, jaccardAndOverlapScore, tokenizeAndCanonicalize } from './descriptionAgent';

// ============================================================================
// AGENT 3: Location & Time Agent (Campus Spatial Graph & Chronology)
// ============================================================================

export interface CampusZone {
  id: string;
  name: string;
  aliases: string[];
  x: number; // meters relative to campus origin
  y: number;
}

export const CAMPUS_LOCATIONS: CampusZone[] = [
  { id: 'main_library', name: 'Main Library', aliases: ['library', 'reading room', 'study hall', 'stacks', 'quiet floor'], x: 100, y: 120 },
  { id: 'student_union', name: 'Student Union', aliases: ['union', 'student center', 'commons', 'cafe', 'food court', 'lounge'], x: 240, y: 160 },
  { id: 'science_building', name: 'Science Building', aliases: ['science', 'chemistry', 'physics', 'biology', 'lab wing', 'science hall'], x: 140, y: 260 },
  { id: 'engineering_hall', name: 'Engineering Hall', aliases: ['engineering', 'cs building', 'computer science', 'makerspace', 'lecture hall b', 'eng hall'], x: 290, y: 310 },
  { id: 'central_quad', name: 'Central Quad', aliases: ['quad', 'courtyard', 'lawn', 'bench', 'fountain', 'plaza'], x: 180, y: 180 },
  { id: 'campus_security', name: 'Campus Security Desk', aliases: ['security', 'lost and found desk', 'police', 'helpdesk', 'reception', 'welcome center'], x: 220, y: 100 },
  { id: 'auditorium', name: 'Main Auditorium', aliases: ['auditorium', 'theater', 'lecture hall', 'hall a', 'assembly'], x: 350, y: 150 },
  { id: 'dining_commons', name: 'Dining Commons', aliases: ['dining', 'cafeteria', 'canteen', 'mess hall'], x: 80, y: 220 },
  { id: 'sports_complex', name: 'Recreation & Sports Complex', aliases: ['gym', 'sports', 'fitness', 'stadium', 'field', 'rec center'], x: 480, y: 380 },
  { id: 'north_residence', name: 'North Residence Hall', aliases: ['dorm', 'residence', 'hostel', 'north hall', 'housing'], x: 60, y: 420 },
  { id: 'transit_hub', name: 'Campus Transit Hub', aliases: ['bus stop', 'shuttle', 'parking', 'transit', 'station'], x: 420, y: 80 },
];

export const SAFE_HANDOVER_LOCATIONS = [
  'Campus Security Desk (Main Lobby)',
  'Student Union Information Desk',
  'Main Library Circulation Counter',
  'Engineering Hall Front Reception',
  'Science Building Atrium Desk',
] as const;

export function resolveCampusZone(locationText: string): CampusZone | null {
  const normalized = locationText.toLowerCase().trim();
  for (const zone of CAMPUS_LOCATIONS) {
    if (normalized.includes(zone.name.toLowerCase())) return zone;
    for (const alias of zone.aliases) {
      if (normalized.includes(alias)) return zone;
    }
  }
  return null;
}

function parseDateTimeToMs(dateStr: string, timeStr: string): number {
  const safeTime = /^\d{2}:\d{2}/.test(timeStr) ? timeStr.slice(0, 5) : '12:00';
  return Date.parse(`${dateStr}T${safeTime}:00`);
}

function evaluateLocationProximity(
  lostLocation: string,
  foundLocation: string
): { locationScore: number; distanceLabel: string; locationReason: string } {
  const zoneLost = resolveCampusZone(lostLocation);
  const zoneFound = resolveCampusZone(foundLocation);
  const normLost = lostLocation.toLowerCase().trim();
  const normFound = foundLocation.toLowerCase().trim();

  if (normLost === normFound) {
    return {
      locationScore: 100,
      distanceLabel: 'Exact same location',
      locationReason: `Both reports cite "${lostLocation}".`,
    };
  }

  if (zoneLost && zoneFound) {
    if (zoneLost.id === zoneFound.id) {
      return {
        locationScore: 94,
        distanceLabel: `Same building/zone (${zoneLost.name})`,
        locationReason: `Both locations fall within ${zoneLost.name}.`,
      };
    }

    const distMeters = Math.round(
      Math.hypot(zoneLost.x - zoneFound.x, zoneLost.y - zoneFound.y)
    );
    if (zoneFound.id === 'campus_security') {
      return {
        locationScore: Math.max(72, Math.round(92 - distMeters * 0.05)),
        distanceLabel: `Turned in to ${zoneFound.name} (~${distMeters}m from ${zoneLost.name})`,
        locationReason: `Found item logged at Campus Security Desk, consistent with campus drop-off from ${zoneLost.name}.`,
      };
    }
    if (distMeters <= 120) {
      return {
        locationScore: 84,
        distanceLabel: `Adjacent zone (~${distMeters}m apart)`,
        locationReason: `${zoneLost.name} and ${zoneFound.name} are immediately adjacent (~${distMeters}m).`,
      };
    }
    if (distMeters <= 250) {
      return {
        locationScore: 66,
        distanceLabel: `Nearby campus walk (~${distMeters}m apart)`,
        locationReason: `${zoneLost.name} is within a short walk (~${distMeters}m) of ${zoneFound.name}.`,
      };
    }
    return {
      locationScore: Math.max(20, Math.round(60 - (distMeters - 250) * 0.12)),
      distanceLabel: `Distant campus zones (~${distMeters}m apart)`,
      locationReason: `${zoneLost.name} and ${zoneFound.name} are separated by ~${distMeters}m.`,
    };
  }

  const locTokensA = new Set(tokenizeAndCanonicalize(lostLocation));
  const locTokensB = new Set(tokenizeAndCanonicalize(foundLocation));
  const tokenSim = jaccardAndOverlapScore(locTokensA, locTokensB);
  return {
    locationScore: Math.max(25, tokenSim),
    distanceLabel: tokenSim >= 50 ? 'Partial location name overlap' : 'Different location descriptions',
    locationReason: `Textual location similarity between "${lostLocation}" and "${foundLocation}".`,
  };
}

function evaluateTimeProximity(
  lostDate: string,
  lostTime: string,
  foundDate: string,
  foundTime: string
): { timeScore: number; timeDeltaHours: number; chronologyValid: boolean; timeReason: string } {
  const hasLostDate = Boolean(lostDate && lostDate.trim().length >= 8);
  const hasFoundDate = Boolean(foundDate && foundDate.trim().length >= 8);
  const lostTs = hasLostDate ? parseDateTimeToMs(lostDate, lostTime) : Number.NaN;
  const foundTs = hasFoundDate ? parseDateTimeToMs(foundDate, foundTime) : Number.NaN;
  const diffHours = (foundTs - lostTs) / (1000 * 60 * 60);

  if (Number.isNaN(diffHours)) {
    return {
      timeScore: 40,
      timeDeltaHours: 0,
      chronologyValid: true,
      timeReason: 'Date or time metadata is incomplete; conservative timing baseline applied.',
    };
  }

  const roundedDelta = Math.round(diffHours * 10) / 10;

  if (diffHours < -3) {
    return {
      timeScore: diffHours < -24 ? 5 : 22,
      timeDeltaHours: roundedDelta,
      chronologyValid: false,
      timeReason: `Item was reported found ${Math.abs(Math.round(diffHours))}h before the reported loss time.`,
    };
  }
  if (diffHours <= 4) {
    return {
      timeScore: 96,
      timeDeltaHours: roundedDelta,
      chronologyValid: true,
      timeReason:
        diffHours < 0
          ? `Reported within ${Math.abs(Math.round(diffHours * 60))} mins (within approximate clock margin).`
          : `Found within ${Math.max(1, Math.round(diffHours))}h of being lost.`,
    };
  }
  if (diffHours <= 24) {
    return {
      timeScore: 85,
      timeDeltaHours: roundedDelta,
      chronologyValid: true,
      timeReason: `Found ${Math.round(diffHours)} hours after the reported loss.`,
    };
  }
  if (diffHours <= 72) {
    return {
      timeScore: 68,
      timeDeltaHours: roundedDelta,
      chronologyValid: true,
      timeReason: `Found ${(diffHours / 24).toFixed(1)} days after reported loss (reasonable campus recovery delay).`,
    };
  }
  if (diffHours <= 168) {
    return {
      timeScore: 46,
      timeDeltaHours: roundedDelta,
      chronologyValid: true,
      timeReason: `Found ${Math.round(diffHours / 24)} days after reported loss.`,
    };
  }
  return {
    timeScore: 20,
    timeDeltaHours: roundedDelta,
    chronologyValid: true,
    timeReason: `More than a week (${Math.round(diffHours / 24)} days) elapsed between reports.`,
  };
}

export function compareLocationAndTime(
  lostLocation: string,
  foundLocation: string,
  lostDate: string,
  lostTime: string,
  foundDate: string,
  foundTime: string
): LocationTimeComparison {
  const loc = evaluateLocationProximity(lostLocation, foundLocation);
  const time = evaluateTimeProximity(lostDate, lostTime, foundDate, foundTime);

  return {
    locationScore: clampScore(loc.locationScore),
    timeScore: clampScore(time.timeScore),
    distanceLabel: loc.distanceLabel,
    timeDeltaHours: time.timeDeltaHours,
    chronologyValid: time.chronologyValid,
    locationReason: loc.locationReason,
    timeReason: time.timeReason,
  };
}

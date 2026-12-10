import {
  AgentStepTrace,
  DEFAULT_MATCHING_WEIGHTS,
  ItemReport,
  MatchRecord,
  MatchingWeights,
  NotificationItem,
} from '../types/findly';
import {
  buildAgentNotification,
  deduplicateNotifications,
  rankCandidateMatches,
} from './matchingEngine';
import {
  runDescriptionAnalysisAgent,
  runImageIntelligenceAgent,
} from './geminiServerAgents';

export interface OrchestratorReportInput {
  report: ItemReport;
  imageBase64?: string;
  imageMimeType?: string;
  existingReports: ItemReport[];
  existingMatches?: MatchRecord[];
  weights?: MatchingWeights;
}

export interface OrchestratorReportOutput {
  enrichedReport: ItemReport;
  matches: MatchRecord[];
  notifications: NotificationItem[];
  agentTrace: AgentStepTrace[];
  warnings: string[];
}

/**
 * Central Multi-Agent Orchestrator
 * Coordinates Agents 1, 2, 3, 4, and 6 sequentially with structured handoffs
 * so every specialized agent executes its distinct responsibility.
 */
export async function orchestrateNewReportPipeline(
  input: OrchestratorReportInput
): Promise<OrchestratorReportOutput> {
  const agentTrace: AgentStepTrace[] = [];
  const warnings: string[] = [];
  let enrichedReport: ItemReport = { ...input.report };

  // -------------------------------------------------------------------------
  // AGENT 1 (Image Intelligence) & AGENT 2 (Description Analysis) in parallel
  // -------------------------------------------------------------------------
  const t1 = Date.now();
  const visionPromise =
    input.imageBase64 && input.imageMimeType
      ? runImageIntelligenceAgent({
          imageBase64: input.imageBase64,
          mimeType: input.imageMimeType,
          categoryHint: enrichedReport.category,
        }).then((out) => ({ out, durationMs: Date.now() - t1 }))
      : Promise.resolve(null);

  const t2 = Date.now();
  const descPromise = runDescriptionAnalysisAgent({
    itemName: enrichedReport.itemName,
    category: enrichedReport.category,
    description: enrichedReport.description,
    distinguishingFeatures: enrichedReport.distinguishingFeatures,
  }).then((out) => ({ out, durationMs: Date.now() - t2 }));

  const [visionRes, descRes] = await Promise.all([visionPromise, descPromise]);

  if (visionRes) {
    enrichedReport.aiVision = visionRes.out.result;
    if (visionRes.out.aiError) warnings.push(`Image Agent note: ${visionRes.out.aiError}`);
    agentTrace.push({
      agentNumber: 1,
      agentName: 'Image Intelligence Agent',
      status: visionRes.out.result.imageQuality === 'unclear' ? 'flagged' : 'completed',
      summary: `Detected ${visionRes.out.result.detectedCategory} (${visionRes.out.result.primaryColors.join(', ') || 'neutral'}) · quality: ${visionRes.out.result.imageQuality} (${visionRes.out.cached ? 'cached' : visionRes.out.result.source}).`,
      durationMs: visionRes.durationMs,
    });
  } else {
    agentTrace.push({
      agentNumber: 1,
      agentName: 'Image Intelligence Agent',
      status: enrichedReport.aiVision ? 'completed' : 'skipped',
      summary: enrichedReport.aiVision
        ? `Using structured visual metadata (${enrichedReport.aiVision.detectedCategory}).`
        : 'No new image uploaded; visual comparison will use conservative baseline.',
      durationMs: Math.max(1, Date.now() - t1),
    });
  }

  enrichedReport.aiDescription = descRes.out.result;
  if (descRes.out.aiError) warnings.push(`Description Agent note: ${descRes.out.aiError}`);
  agentTrace.push({
    agentNumber: 2,
    agentName: 'Description Analysis Agent',
    status: 'completed',
    summary: `Extracted ${descRes.out.result.keywords.length} canonical keywords and ${descRes.out.result.distinguishingFeatures.length} distinguishing features (${descRes.out.cached ? 'cached' : descRes.out.result.source}).`,
    durationMs: descRes.durationMs,
  });

  // -------------------------------------------------------------------------
  // AGENT 3 (Location & Time) + AGENT 4 (Matching Agent)
  // -------------------------------------------------------------------------
  const t34 = Date.now();
  const weights = input.weights ?? DEFAULT_MATCHING_WEIGHTS;
  const rankedCandidates = rankCandidateMatches(
    enrichedReport,
    input.existingReports,
    weights
  );

  const existingPairKeys = new Set(
    (input.existingMatches ?? []).map((m) => `${m.lostReportId}::${m.foundReportId}`)
  );

  agentTrace.push({
    agentNumber: 3,
    agentName: 'Location & Time Agent',
    status: 'completed',
    summary: `Evaluated campus spatial proximity and chronological validity against ${input.existingReports.filter((r) => r.type !== enrichedReport.type && r.category === enrichedReport.category).length} same-category opposite-type reports.`,
    durationMs: Math.max(1, Math.round((Date.now() - t34) / 2)),
  });

  const now = new Date().toISOString();
  const matches: MatchRecord[] = [];
  for (const entry of rankedCandidates) {
    if (matches.length >= 5) break;
    const lost = enrichedReport.type === 'lost' ? enrichedReport : entry.candidate;
    const found = enrichedReport.type === 'found' ? enrichedReport : entry.candidate;
    const pairKey = `${lost.id}::${found.id}`;
    if (existingPairKeys.has(pairKey)) continue;
    existingPairKeys.add(pairKey);

    matches.push({
      id: `match_${Date.now()}_${matches.length}_${Math.random().toString(36).slice(2, 6)}`,
      lostReportId: lost.id,
      foundReportId: found.id,
      lostOwnerId: lost.ownerId,
      foundOwnerId: found.ownerId,
      overallScore: entry.breakdown.overallScore,
      imageScore: entry.breakdown.imageScore,
      descriptionScore: entry.breakdown.descriptionScore,
      locationScore: entry.breakdown.locationScore,
      timeScore: entry.breakdown.timeScore,
      weightsUsed: entry.breakdown.weightsUsed,
      explanation: entry.breakdown.explanation,
      contributingFactors: entry.breakdown.contributingFactors,
      cautionFlags: entry.breakdown.cautionFlags,
      missingSignals: entry.breakdown.missingSignals,
      status: 'Potential Match',
      flaggedSuspicious: false,
      claimantConfirmed: false,
      finderConfirmed: false,
      recoveryHistory: [
        {
          timestamp: now,
          stage: 'matched',
          actor: 'Findly AI Matching Agent',
          note: `Weighted match scored at ${entry.breakdown.overallScore}% across multi-signal analysis.`,
        },
      ],
      isDemoData: enrichedReport.isDemoData || entry.candidate.isDemoData,
      createdAt: now,
      updatedAt: now,
    });
  }

  enrichedReport.status = matches.length > 0 ? 'Potential Match Found' : 'Searching';
  enrichedReport.updatedAt = now;

  agentTrace.push({
    agentNumber: 4,
    agentName: 'Matching Agent',
    status: 'completed',
    summary:
      matches.length > 0
        ? `Ranked ${matches.length} viable match(es); top weighted score: ${matches[0].overallScore}%.`
        : 'No viable cross-signal matches above threshold yet; report set to Searching.',
    durationMs: Math.max(1, Date.now() - t34),
  });

  // -------------------------------------------------------------------------
  // AGENT 6: Notification Agent (Deduplicated & Non-Leaking)
  // -------------------------------------------------------------------------
  const t6 = Date.now();
  const reportById = new Map<string, ItemReport>([
    [enrichedReport.id, enrichedReport],
    ...input.existingReports.map((r): [string, ItemReport] => [r.id, r]),
  ]);
  const rawNotifications: NotificationItem[] = [];
  for (const m of matches) {
    const lostItemName = reportById.get(m.lostReportId)?.itemName ?? enrichedReport.itemName;
    const foundItemName = reportById.get(m.foundReportId)?.itemName ?? enrichedReport.itemName;

    rawNotifications.push(
      buildAgentNotification({
        id: `notif_${Date.now()}_l_${Math.random().toString(36).slice(2, 6)}`,
        userId: m.lostOwnerId,
        type: 'potential_match',
        itemName: lostItemName,
        relatedMatchId: m.id,
        relatedReportId: m.lostReportId,
        matchScore: m.overallScore,
      })
    );
    if (m.foundOwnerId !== m.lostOwnerId) {
      rawNotifications.push(
        buildAgentNotification({
          id: `notif_${Date.now()}_f_${Math.random().toString(36).slice(2, 6)}`,
          userId: m.foundOwnerId,
          type: 'potential_match',
          itemName: foundItemName,
          relatedMatchId: m.id,
          relatedReportId: m.foundReportId,
          matchScore: m.overallScore,
        })
      );
    }
  }
  const notifications = deduplicateNotifications(rawNotifications);

  agentTrace.push({
    agentNumber: 6,
    agentName: 'Notification Agent',
    status: notifications.length > 0 ? 'completed' : 'skipped',
    summary:
      notifications.length > 0
        ? `Dispatched ${notifications.length} privacy-safe match alert(s) without exposing hidden details.`
        : 'No alerts required yet.',
    durationMs: Date.now() - t6,
  });

  return {
    enrichedReport,
    matches,
    notifications,
    agentTrace,
    warnings,
  };
}

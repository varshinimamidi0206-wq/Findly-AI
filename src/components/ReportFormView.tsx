import React, { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, Lock, Upload } from 'lucide-react';
import {
  AgentStepTrace,
  ContactPreference,
  ImageIntelligenceOutput,
  ITEM_CATEGORIES,
  ItemCategory,
  ItemReport,
  MatchRecord,
  NotificationItem,
  ReportType,
  UserProfile,
} from '../types/findly';
import {
  CAMPUS_LOCATIONS,
  detectDuplicateReport,
  SAFE_HANDOVER_LOCATIONS,
} from '../agents/matchingEngine';
import {
  analyzeItemImage,
  processReportWithAgents,
  uploadValidatedImage,
} from '../services/api';
import {
  persistMatchToFirestore,
  persistNotificationToFirestore,
  persistReportToFirestore,
  uploadItemImageToCloudStorage,
} from '../services/firebase';
import { DEMO_IMAGES } from '../data/demoSeed';
import { optimizeImageFile } from '../utils/imageOptimizer';
import { ItemPhoto } from './ItemPhoto';

interface ReportFormViewProps {
  mode: ReportType;
  user: UserProfile;
  existingReports: ItemReport[];
  existingMatches?: MatchRecord[];
  onReportProcessed: (payload: {
    report: ItemReport;
    matches: MatchRecord[];
    notifications: NotificationItem[];
    trace: AgentStepTrace[];
  }) => void;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const SAMPLE_PRESETS = [
  { label: 'Black Laptop Backpack', url: DEMO_IMAGES.backpackLost, category: 'Bags' as ItemCategory },
  { label: 'Silver Ultrabook', url: DEMO_IMAGES.laptopFound, category: 'Electronics' as ItemCategory },
  { label: 'Wireless Headphones', url: DEMO_IMAGES.headphones, category: 'Electronics' as ItemCategory },
  { label: 'Leather Wallet', url: DEMO_IMAGES.wallet, category: 'Wallets and Money' as ItemCategory },
];

export function ReportFormView({
  mode,
  user,
  existingReports,
  existingMatches = [],
  onReportProcessed,
}: ReportFormViewProps) {
  const isLost = mode === 'lost';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [itemName, setItemName] = useState('');
  const [category, setCategory] = useState<ItemCategory>('Bags');
  const [description, setDescription] = useState('');
  const [dateOccurred, setDateOccurred] = useState('2026-12-09');
  const [timeOccurred, setTimeOccurred] = useState('10:30');
  const [location, setLocation] = useState('');
  const [distinguishingFeatures, setDistinguishingFeatures] = useState('');
  const [contactPreference, setContactPreference] = useState<ContactPreference>(
    user.contactPreference || 'in_app'
  );
  const [handoverLocation, setHandoverLocation] = useState<string>(SAFE_HANDOVER_LOCATIONS[0]);
  const [hiddenCharacteristics, setHiddenCharacteristics] = useState('');

  // Image state
  const [imagePreviewUrl, setImagePreviewUrl] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageBase64, setImageBase64] = useState<string | undefined>(undefined);
  const [imageMimeType, setImageMimeType] = useState<string | undefined>(undefined);
  const [visionPreview, setVisionPreview] = useState<ImageIntelligenceOutput | null>(null);
  const [visionWarning, setVisionWarning] = useState<string | null>(null);
  const [analyzingImage, setAnalyzingImage] = useState(false);

  // Form validation & submission state
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicateWarning, setDuplicateWarning] = useState<ItemReport | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [completedTrace, setCompletedTrace] = useState<AgentStepTrace[] | null>(null);
  const [matchesFoundCount, setMatchesFoundCount] = useState<number>(0);

  const [imageOptimizationNote, setImageOptimizationNote] = useState<string | null>(null);

  const handleFileChange = async (file: File | null) => {
    setErrors((prev) => ({ ...prev, image: '' }));
    setVisionPreview(null);
    setVisionWarning(null);
    setImageOptimizationNote(null);
    if (!file) return;

    if (!ALLOWED_TYPES.includes(file.type)) {
      setErrors((prev) => ({
        ...prev,
        image: 'Only JPEG, PNG, or WEBP photographs are accepted.',
      }));
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setErrors((prev) => ({
        ...prev,
        image: 'Image exceeds the 5 MB upload limit. Choose a smaller photo.',
      }));
      return;
    }

    try {
      const optimized = await optimizeImageFile(file);
      setImageFile(optimized.file);
      setImagePreviewUrl(optimized.dataUrl);
      setImageBase64(optimized.base64);
      setImageMimeType(optimized.mimeType);
      if (optimized.optimizedBytes < optimized.originalBytes) {
        const origKb = Math.round(optimized.originalBytes / 1024);
        const optKb = Math.round(optimized.optimizedBytes / 1024);
        setImageOptimizationNote(`Optimized for faster AI analysis (${origKb} KB -> ${optKb} KB)`);
      }
    } catch {
      setErrors((prev) => ({
        ...prev,
        image: 'Unable to read image file. Please try another JPEG, PNG, or WEBP photo.',
      }));
    }
  };

  const handleAnalyzePreview = async () => {
    if (!imageBase64 || !imageMimeType) {
      setErrors((prev) => ({
        ...prev,
        image: 'Upload an image file first to run live Gemini Vision analysis.',
      }));
      return;
    }
    setAnalyzingImage(true);
    setVisionWarning(null);
    try {
      const { analysis, warning } = await analyzeItemImage({
        imageBase64,
        mimeType: imageMimeType,
        categoryHint: category,
      });
      setVisionPreview(analysis);
      setVisionWarning(warning);
      if (ITEM_CATEGORIES.includes(analysis.detectedCategory)) {
        setCategory(analysis.detectedCategory);
      }
    } catch (err) {
      setVisionWarning(err instanceof Error ? err.message : 'Unable to analyze image.');
    } finally {
      setAnalyzingImage(false);
    }
  };

  const validateForm = (): boolean => {
    const next: Record<string, string> = {};
    if (itemName.trim().length < 2) next.itemName = 'Enter an item name (at least 2 characters).';
    if (description.trim().length < 10)
      next.description = 'Provide a clear description (at least 10 characters).';
    if (!dateOccurred) next.dateOccurred = `Select the date ${isLost ? 'lost' : 'found'}.`;
    if (!timeOccurred) next.timeOccurred = `Select an approximate time ${isLost ? 'lost' : 'found'}.`;
    if (location.trim().length < 2)
      next.location = `Specify where the item was ${isLost ? 'lost' : 'found'}.`;
    if (isLost && distinguishingFeatures.trim().length < 4) {
      next.distinguishingFeatures = 'List at least one distinguishing feature to improve accuracy.';
    }
    if (!isLost && hiddenCharacteristics.trim().length < 8) {
      next.hiddenCharacteristics =
        'Provide private identifying details (kept secret) so Agent 5 can verify the rightful owner.';
    }
    if (!imagePreviewUrl) {
      next.image = 'Upload an item photograph (or pick a sample campus image below for testing).';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent, allowDuplicate = false) => {
    e.preventDefault();
    setSubmitError(null);
    setCompletedTrace(null);

    if (!validateForm()) return;

    if (!allowDuplicate) {
      const dup = detectDuplicateReport(
        {
          type: mode,
          ownerId: user.uid,
          itemName: itemName.trim(),
          category,
          location: location.trim(),
          dateOccurred,
        },
        existingReports
      );
      if (dup) {
        setDuplicateWarning(dup);
        return;
      }
    }

    setDuplicateWarning(null);
    setSubmitting(true);

    try {
      let resolvedImageUrl = imagePreviewUrl;

      // Upload actual user files either to Firebase Cloud Storage or validated server uploads
      if (imageFile && imagePreviewUrl.startsWith('data:image/')) {
        let uploadedUrl: string | null = null;
        if (!user.isDemoUser) {
          uploadedUrl = await uploadItemImageToCloudStorage(imageFile, user.uid);
        }
        if (!uploadedUrl && imageMimeType) {
          const uploaded = await uploadValidatedImage(
            imagePreviewUrl,
            imageMimeType,
            imageFile.name
          );
          uploadedUrl = uploaded.url;
        }
        if (uploadedUrl) {
          resolvedImageUrl = uploadedUrl;
        }
      }

      const now = new Date().toISOString();
      const reportId = `rep_${mode}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      const draftReport: ItemReport = {
        id: reportId,
        ownerId: user.uid,
        ownerName: user.displayName,
        type: mode,
        visibility: 'campus',
        itemName: itemName.trim(),
        category,
        description: description.trim(),
        imageUrl: resolvedImageUrl,
        dateOccurred,
        timeOccurred,
        location: location.trim(),
        distinguishingFeatures: distinguishingFeatures.trim(),
        contactPreference,
        handoverLocation: !isLost ? handoverLocation : undefined,
        status: 'Submitted',
        flaggedSuspicious: false,
        aiVision: visionPreview ?? undefined,
        isDemoData: user.isDemoUser,
        createdAt: now,
        updatedAt: now,
      };

      const pipelineResult = await processReportWithAgents({
        report: draftReport,
        hiddenCharacteristics: !isLost ? hiddenCharacteristics.trim() : undefined,
        imageBase64: !visionPreview ? imageBase64 : undefined,
        imageMimeType: !visionPreview ? imageMimeType : undefined,
        existingReports,
        existingMatches,
      });

      // Persist live authenticated user reports to Firestore (isolated secrets go to /secrets/verification)
      if (!user.isDemoUser) {
        await persistReportToFirestore(
          pipelineResult.enrichedReport,
          !isLost ? hiddenCharacteristics.trim() : undefined
        );
        for (const m of pipelineResult.matches) {
          await persistMatchToFirestore(m);
        }
        for (const n of pipelineResult.notifications) {
          await persistNotificationToFirestore(n);
        }
      }

      setCompletedTrace(pipelineResult.agentTrace);
      setMatchesFoundCount(pipelineResult.matches.length);
      onReportProcessed({
        report: pipelineResult.enrichedReport,
        matches: pipelineResult.matches,
        notifications: pipelineResult.notifications,
        trace: pipelineResult.agentTrace,
      });

      // Reset inputs for clean next entry
      setItemName('');
      setDescription('');
      setLocation('');
      setDistinguishingFeatures('');
      setHiddenCharacteristics('');
      setImagePreviewUrl('');
      setImageFile(null);
      setImageBase64(undefined);
      setImageMimeType(undefined);
      setVisionPreview(null);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <div className="pb-5 border-b border-slate-200">
          <h2 className="text-xl font-bold text-slate-900">
            {isLost ? 'Report a Lost Item' : 'Report a Found Item'}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {isLost
              ? 'Provide accurate visual, descriptive, and location details so Findly AI can match your report against found submissions.'
              : 'Log a found campus belonging safely. Sensitive identifying details are stored privately for ownership verification and never displayed publicly.'}
          </p>
        </div>

        {completedTrace && (
          <div
            role="status"
            className="mt-6 bg-emerald-50 border border-emerald-200 rounded-xl p-5"
          >
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex-1">
                <p className="text-sm font-semibold text-emerald-900">
                  Report submitted and analyzed by the Multi-Agent Orchestrator
                </p>
                <p className="mt-1 text-xs text-emerald-800">
                  {matchesFoundCount > 0
                    ? `Agent 4 identified ${matchesFoundCount} potential match(es) and Agent 6 dispatched notifications.`
                    : 'No matching opposite-type report meets threshold yet. Your report is active in Searching status.'}
                </p>
                <ul className="mt-3 space-y-1.5">
                  {completedTrace.map((t) => (
                    <li key={t.agentNumber} className="text-xs text-emerald-900/90 flex gap-2">
                      <span className="font-mono font-semibold shrink-0">
                        Agent 0{t.agentNumber} ({t.durationMs}ms):
                      </span>
                      <span>{t.summary}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        {duplicateWarning && (
          <div
            role="alert"
            className="mt-6 bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-xs text-amber-900">
                <p className="font-semibold">Possible duplicate submission detected</p>
                <p className="mt-0.5">
                  You already have an active report for &ldquo;{duplicateWarning.itemName}&rdquo; at{' '}
                  {duplicateWarning.location} on {duplicateWarning.dateOccurred}.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => handleSubmit(e, true)}
              className="px-3.5 py-2 text-xs font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              Submit Anyway
            </button>
          </div>
        )}

        <form onSubmit={(e) => handleSubmit(e, false)} className="mt-6 space-y-6" noValidate>
          {/* Item Name & Category */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label htmlFor="report-item-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Item Name <span className="text-red-600">*</span>
              </label>
              <input
                id="report-item-name"
                type="text"
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder={isLost ? 'e.g., Matte Black Laptop Backpack' : 'e.g., Black Nylon Rucksack'}
                maxLength={140}
                required
                aria-invalid={Boolean(errors.itemName)}
                aria-describedby={errors.itemName ? 'err-item-name' : undefined}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A8A]"
              />
              {errors.itemName && (
                <p id="err-item-name" className="mt-1 text-xs text-red-600" role="alert">
                  {errors.itemName}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="report-category" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Item Category <span className="text-red-600">*</span>
              </label>
              <select
                id="report-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ItemCategory)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-[#1E3A8A]"
              >
                {ITEM_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Description */}
          <div>
            <label htmlFor="report-description" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Public Item Description <span className="text-red-600">*</span>
            </label>
            <textarea
              id="report-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={2000}
              placeholder={
                isLost
                  ? 'Describe color, size, material, and general appearance...'
                  : 'Describe general visible traits without exposing private ID numbers, contents, or serial codes...'
              }
              required
              aria-invalid={Boolean(errors.description)}
              aria-describedby={errors.description ? 'err-description' : undefined}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A8A]"
            />
            {errors.description && (
              <p id="err-description" className="mt-1 text-xs text-red-600" role="alert">
                {errors.description}
              </p>
            )}
          </div>

          {/* Date, Time, Location */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div>
              <label htmlFor="report-date" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isLost ? 'Date Lost' : 'Date Found'} <span className="text-red-600">*</span>
              </label>
              <input
                id="report-date"
                type="date"
                value={dateOccurred}
                onChange={(e) => setDateOccurred(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-[#1E3A8A]"
              />
              {errors.dateOccurred && (
                <p className="mt-1 text-xs text-red-600" role="alert">
                  {errors.dateOccurred}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="report-time" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isLost ? 'Approximate Time Lost' : 'Time Found'} <span className="text-red-600">*</span>
              </label>
              <input
                id="report-time"
                type="time"
                value={timeOccurred}
                onChange={(e) => setTimeOccurred(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-[#1E3A8A]"
              />
              {errors.timeOccurred && (
                <p className="mt-1 text-xs text-red-600" role="alert">
                  {errors.timeOccurred}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="report-location" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isLost ? 'Location Lost' : 'Location Found'} <span className="text-red-600">*</span>
              </label>
              <input
                id="report-location"
                list="campus-zones-list"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g., Main Library 2nd Floor"
                maxLength={200}
                required
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A8A]"
              />
              <datalist id="campus-zones-list">
                {CAMPUS_LOCATIONS.map((z) => (
                  <option key={z.id} value={z.name} />
                ))}
              </datalist>
              {errors.location && (
                <p className="mt-1 text-xs text-red-600" role="alert">
                  {errors.location}
                </p>
              )}
            </div>
          </div>

          {/* Distinguishing Features / Observations */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label htmlFor="report-features" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isLost ? 'Distinguishing Features' : 'Additional Public Observations'}{' '}
                {isLost && <span className="text-red-600">*</span>}
              </label>
              <input
                id="report-features"
                type="text"
                value={distinguishingFeatures}
                onChange={(e) => setDistinguishingFeatures(e.target.value)}
                placeholder={
                  isLost
                    ? 'e.g., Silver zipper pulls, scuff on base, navy decal'
                    : 'e.g., Turned in dry and intact, silver zipper hardware'
                }
                maxLength={1000}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A8A]"
              />
              {errors.distinguishingFeatures && (
                <p className="mt-1 text-xs text-red-600" role="alert">
                  {errors.distinguishingFeatures}
                </p>
              )}
            </div>

            {isLost ? (
              <div>
                <label htmlFor="report-contact" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Contact Preference
                </label>
                <select
                  id="report-contact"
                  value={contactPreference}
                  onChange={(e) => setContactPreference(e.target.value as ContactPreference)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-[#1E3A8A]"
                >
                  <option value="in_app">In-App Notifications Only (Private)</option>
                  <option value="campus_desk">Campus Security Desk Mediation</option>
                  <option value="email">Campus Email After Verification</option>
                </select>
              </div>
            ) : (
              <div>
                <label htmlFor="report-handover" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Safe Handover Location
                </label>
                <select
                  id="report-handover"
                  value={handoverLocation}
                  onChange={(e) => setHandoverLocation(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-[#1E3A8A]"
                >
                  {SAFE_HANDOVER_LOCATIONS.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Protected Finder Secret Field (Found Reports Only) */}
          {!isLost && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <Lock className="w-4 h-4 text-[#1E3A8A]" aria-hidden="true" />
                <label htmlFor="report-hidden-secrets">
                  Protected Verification Details (Private — Never Shown Publicly){' '}
                  <span className="text-red-600">*</span>
                </label>
              </div>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Enter hidden contents, inner lining color, attached keychains, or concealed markings. Stored exclusively in our isolated verification vault so Agent 5 can verify claimants without revealing answers.
              </p>
              <textarea
                id="report-hidden-secrets"
                rows={3}
                value={hiddenCharacteristics}
                onChange={(e) => setHiddenCharacteristics(e.target.value)}
                maxLength={2000}
                placeholder="e.g., Green notebook and TI-84 calculator inside front pocket; orange carabiner keychain; teal interior lining."
                required
                className="mt-3 w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A8A]"
              />
              {errors.hiddenCharacteristics && (
                <p className="mt-1 text-xs text-red-600" role="alert">
                  {errors.hiddenCharacteristics}
                </p>
              )}
            </div>
          )}

          {/* Image Upload & Agent 1 Vision Preview */}
          <div className="border-t border-slate-200 pt-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <div>
                <p id="report-image-label" className="block text-xs font-semibold text-slate-700">
                  Item Photograph <span className="text-red-600">*</span>
                </p>
                <p className="text-xs text-slate-500">
                  JPEG, PNG, or WEBP up to 5 MB. Analyzed by Agent 1 (Gemini Vision).
                </p>
              </div>

              {imageBase64 && (
                <button
                  type="button"
                  onClick={handleAnalyzePreview}
                  disabled={analyzingImage}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1E3A8A] bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{analyzingImage ? 'Analyzing photo...' : 'Run Agent 1 Vision Preview'}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div>
                <input
                  ref={fileInputRef}
                  id="report-image-upload"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="sr-only"
                />
                <button
                  type="button"
                  aria-labelledby="report-image-label"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full h-44 border border-dashed border-slate-300 hover:border-[#1E3A8A] hover:bg-slate-50 rounded-xl flex flex-col items-center justify-center p-5 text-center transition-colors cursor-pointer"
                >
                  <Upload className="w-6 h-6 text-slate-400 mb-2" aria-hidden="true" />
                  <span className="text-sm font-medium text-slate-800">
                    {imageFile ? imageFile.name : 'Click to upload item photo'}
                  </span>
                  <span className="mt-1 text-xs text-slate-500">
                    {imageOptimizationNote || 'Validated for file type & 5 MB limit'}
                  </span>
                </button>

                {/* Quick sample campus photos for easy verification / testing */}
                <div className="mt-3">
                  <p className="text-[11px] font-medium text-slate-500 mb-1.5">
                    Or attach a sample campus photo:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {SAMPLE_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setImagePreviewUrl(preset.url);
                          setImageFile(null);
                          setImageBase64(undefined);
                          setCategory(preset.category);
                          setErrors((prev) => ({ ...prev, image: '' }));
                        }}
                        className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                {imagePreviewUrl ? (
                  <div className="space-y-3">
                    <ItemPhoto
                      src={imagePreviewUrl}
                      alt="Uploaded item preview"
                      category={category}
                      className="w-full h-44 rounded-xl border border-slate-200"
                    />
                    {visionPreview && (
                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                        <p className="font-semibold text-slate-900">
                          Agent 1 Vision Output ({visionPreview.imageQuality})
                        </p>
                        <p className="text-slate-600">{visionPreview.summary}</p>
                        <p className="text-slate-500">
                          Category: {visionPreview.detectedCategory} · Colors:{' '}
                          {visionPreview.primaryColors.join(', ') || 'None detected'}
                          {visionPreview.visibleBrand ? ` · Brand: ${visionPreview.visibleBrand}` : ''}
                        </p>
                      </div>
                    )}
                    {visionWarning && (
                      <p className="text-xs text-amber-700">{visionWarning}</p>
                    )}
                  </div>
                ) : (
                  <div className="h-44 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-xs text-slate-400 px-6 text-center">
                    Photo preview and Agent 1 structured visual inspection will appear here.
                  </div>
                )}
              </div>
            </div>

            {errors.image && (
              <p className="mt-2 text-xs text-red-600" role="alert">
                {errors.image}
              </p>
            )}
          </div>

          {submitError && (
            <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
              {submitError}
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 text-sm font-semibold text-white bg-[#1E3A8A] hover:bg-[#172E6E] disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {submitting
                ? 'Running 7-Agent Matching Pipeline...'
                : isLost
                  ? 'Submit Lost Item Report'
                  : 'Submit Found Item Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

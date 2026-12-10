import { useRef } from 'react';
import { Eye, Upload } from 'lucide-react';
import { ImageIntelligenceOutput, ItemCategory } from '../../types/findly';
import { DEMO_IMAGES } from '../../data/demoSeed';
import { ItemPhoto } from '../common/ItemPhoto';

const SAMPLE_PRESETS: Array<{ label: string; url: string; category: ItemCategory }> = [
  { label: 'Black Laptop Backpack', url: DEMO_IMAGES.backpackLost, category: 'Bags' },
  { label: 'Silver Ultrabook', url: DEMO_IMAGES.laptopFound, category: 'Electronics' },
  { label: 'Wireless Headphones', url: DEMO_IMAGES.headphones, category: 'Electronics' },
  { label: 'Leather Wallet', url: DEMO_IMAGES.wallet, category: 'Wallets and Money' },
];

interface ReportImageUploadSectionProps {
  category: ItemCategory;
  imageFile: File | null;
  imagePreviewUrl: string;
  imageBase64?: string;
  imageOptimizationNote: string | null;
  visionPreview: ImageIntelligenceOutput | null;
  visionWarning: string | null;
  analyzingImage: boolean;
  error?: string;
  onFileSelected: (file: File | null) => void;
  onAnalyzePreview: () => void;
  onSelectPreset: (preset: { url: string; category: ItemCategory }) => void;
}

export function ReportImageUploadSection({
  category,
  imageFile,
  imagePreviewUrl,
  imageBase64,
  imageOptimizationNote,
  visionPreview,
  visionWarning,
  analyzingImage,
  error,
  onFileSelected,
  onAnalyzePreview,
  onSelectPreset,
}: ReportImageUploadSectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="border-t border-slate-200 pt-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
        <div>
          <p id="report-image-label" className="block text-xs font-semibold text-slate-700">
            Item Photograph <span className="text-red-600">*</span>
          </p>
          <p className="text-xs text-slate-600">
            JPEG, PNG, or WEBP up to 5 MB. Analyzed by Agent 1 (Gemini Vision).
          </p>
        </div>

        {imageBase64 && (
          <button
            type="button"
            onClick={onAnalyzePreview}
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
            onChange={(e) => onFileSelected(e.target.files?.[0] ?? null)}
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
          />
          <button
            type="button"
            aria-labelledby="report-image-label"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'err-report-image' : undefined}
            onClick={() => fileInputRef.current?.click()}
            className="w-full h-44 border border-dashed border-slate-300 hover:border-[#1E3A8A] hover:bg-slate-50 rounded-xl flex flex-col items-center justify-center p-5 text-center transition-colors cursor-pointer"
          >
            <Upload className="w-6 h-6 text-slate-500 mb-2" aria-hidden="true" />
            <span className="text-sm font-medium text-slate-800">
              {imageFile ? imageFile.name : 'Click to upload item photo'}
            </span>
            <span className="mt-1 text-xs text-slate-600">
              {imageOptimizationNote || 'Validated for file type & 5 MB limit'}
            </span>
          </button>

          <div className="mt-3">
            <p className="text-[11px] font-medium text-slate-600 mb-1.5">
              Or attach a sample campus photo:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onSelectPreset({ url: preset.url, category: preset.category })}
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
                alt={`Preview of uploaded ${category} item`}
                category={category}
                className="w-full h-44 rounded-xl border border-slate-200"
              />
              {visionPreview && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                  <p className="font-semibold text-slate-900">
                    Agent 1 Vision Output ({visionPreview.imageQuality})
                  </p>
                  <p className="text-slate-700">{visionPreview.summary}</p>
                  <p className="text-slate-600">
                    Category: {visionPreview.detectedCategory} · Colors:{' '}
                    {visionPreview.primaryColors.join(', ') || 'None detected'}
                    {visionPreview.visibleBrand ? ` · Brand: ${visionPreview.visibleBrand}` : ''}
                  </p>
                </div>
              )}
              {visionWarning && (
                <p role="status" className="text-xs text-amber-800">
                  {visionWarning}
                </p>
              )}
            </div>
          ) : (
            <div className="h-44 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-xs text-slate-600 px-6 text-center">
              Photo preview and Agent 1 structured visual inspection will appear here.
            </div>
          )}
        </div>
      </div>

      {error && (
        <p id="err-report-image" className="mt-2 text-xs text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

import { Tag } from 'lucide-react';
import TagTemplateEditor from '../components/TagTemplateEditor';

// Tag templates for the TSC TE244 (or any label printer). Make one per metal or per design; the
// print window lets staff choose which template to print with.
export default function TagDesignerPage() {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Tag className="w-4 h-4 text-amber-700" />
        <h2 className="font-bold text-sm text-stone-900">Tag Designer · templates</h2>
        <span className="text-xs text-stone-500">Place every field exactly where it should print. Sizes are real millimetres.</span>
      </div>
      <TagTemplateEditor />
    </div>
  );
}

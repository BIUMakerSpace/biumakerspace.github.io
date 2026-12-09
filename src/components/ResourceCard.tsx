import { Play, FileText, BookOpen, ExternalLink, Wrench } from "lucide-react";
import { youTubeEmbedUrl } from "@/lib/youtube";

interface ResourceCardProps {
  title: string;
  description: string;
  url: string;
  type: "video" | "article" | "pdf" | "project";
  isHebrew?: boolean;
}

const typeConfig = {
  video: { icon: Play, label: "סרטון" },
  article: { icon: BookOpen, label: "מדריך" },
  pdf: { icon: FileText, label: "PDF" },
  project: { icon: Wrench, label: "פרויקט" },
};

const ResourceCard = ({ title, description, url, type, isHebrew }: ResourceCardProps) => {
  const { icon: Icon, label } = typeConfig[type];
  const embedUrl = type === "video" ? youTubeEmbedUrl(url) : null;

  return (
    <div className="group rounded-lg border border-border bg-card overflow-hidden transition-all duration-300 hover:border-primary/50 hover:glow-primary">
      {embedUrl && (
        <div className="aspect-video w-full">
          <iframe
            src={embedUrl}
            title={title}
            loading="lazy"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            className="h-full w-full"
          />
        </div>
      )}
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="block p-4 sm:p-5"
      >
        <div className="mb-3 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">
            <Icon className="h-3 w-3" />
            {label}
            {isHebrew && <span className="text-primary">• עברית</span>}
          </span>
          <ExternalLink className="h-4 w-4 text-muted-foreground transition-colors group-hover:text-primary" />
        </div>
        <h3 className="mb-1.5 text-sm font-semibold text-foreground transition-colors group-hover:text-primary">
          {title}
        </h3>
        <p className="text-xs text-muted-foreground">{description}</p>
      </a>
    </div>
  );
};

export default ResourceCard;

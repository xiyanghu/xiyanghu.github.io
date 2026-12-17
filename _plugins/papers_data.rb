# Reads _bibliography/papers.bib and exposes the papers to Liquid as site.data["papers"]
# (file order, which is year desc -> month desc -> peer-reviewed / workshop / preprint -> surname)
# and site.data["area_papers"] (the papers each research area shows on the home page).
#
# Custom bib fields: abbr (venue label), areas (comma-separated research-area slugs from
# _data/research_areas.yml), selected, preview (file in assets/img/publication_preview/),
# award, html, pdf (file in assets/pdf/), code.
require "bibtex"
require "cgi"

module PapersData
  ME_FIRST = "Xiyang"
  ME_LAST = "Hu"
  # Author lists longer than this are shortened around the site owner.
  MAX_AUTHORS = 7
  HOME_PER_AREA = 4
  MONTHS = %w[jan feb mar apr may jun jul aug sep oct nov dec].freeze

  class Generator < Jekyll::Generator
    safe true
    priority :high

    def generate(site)
      path = File.join(site.source, "_bibliography", "papers.bib")
      return unless File.exist?(path)

      src = File.read(path, encoding: "UTF-8").sub(/\A---\s*\n.*?^---\s*\n/m, "")
      # \textit{x} / \emph{x} become <i>x</i>; protect them from the LaTeX decoder.
      src = src.gsub(/\\(?:textit|emph)\{([^{}]*)\}/) { "\u0001#{Regexp.last_match(1)}\u0002" }
      bib = BibTeX.parse(src, strip: false)
      bib.replace_strings
      bib.convert(:latex)

      slugs = (site.data["research_areas"] || []).map { |a| a["slug"] }
      papers = bib.entries.values.map { |e| paper(e, slugs) }
      site.data["papers"] = papers

      featured = {}
      by_key = papers.to_h { |p| [p["key"], p] }
      (site.data["research_areas"] || []).each do |a|
        s = a["slug"]
        if a["featured"]
          # hand-picked papers for this area's home-page row, in the order listed
          picked = a["featured"].map do |k|
            by_key[k] || (Jekyll.logger.warn("papers_data:", "featured #{s}: no paper #{k}") && nil)
          end
          featured[s] = picked.compact.first(a["home_count"] || HOME_PER_AREA)
        else
          tagged = papers.select { |p| p["areas"].include?(s) }
          featured[s] = (tagged.select { |p| p["selected"] } + tagged.reject { |p| p["selected"] }).first(a["home_count"] || HOME_PER_AREA)
        end
      end
      # "All papers" row: the papers listed in _data/home.yml, else the newest selected ones
      all_keys = (site.data["home"] || {})["all_papers"]
      featured["all"] = if all_keys
                          all_keys.map { |k| by_key[k] || (Jekyll.logger.warn("papers_data:", "all_papers: no paper #{k}") && nil) }.compact
                        else
                          papers.select { |p| p["selected"] }.first(HOME_PER_AREA)
                        end
      site.data["area_papers"] = featured
    end

    private

    def field(e, name)
      v = e[name]
      v.nil? ? nil : v.to_s.strip
    end

    def html_text(s)
      CGI.escapeHTML(s.to_s.gsub(/[{}]/, "")).gsub("\u0001", "<i>").gsub("\u0002", "</i>")
    end

    def plain_text(s)
      s.to_s.gsub(/[{}\u0001\u0002]/, "")
    end

    def paper(e, slugs)
      title = field(e, :title)
      venue = field(e, :booktitle) || field(e, :journal)
      venue = "arXiv preprint" if venue.nil? && field(e, :eprint)
      month = (field(e, :month) || "").downcase[0, 3]
      areas = (field(e, :areas) || "").split(",").map(&:strip).reject(&:empty?)
      unknown = areas - slugs
      Jekyll.logger.warn("papers_data:", "#{e.key}: unknown area(s) #{unknown.join(', ')}") unless unknown.empty?
      pdf = field(e, :pdf)
      pdf = "/assets/pdf/#{pdf}" if pdf && !pdf.include?("://")
      url = field(e, :html) || pdf
      abbr = plain_text(field(e, :abbr) || "")
      year = field(e, :year).to_s
      # The venue chip already says "EMNLP 2026"; show the award "EMNLP 2026 Oral Paper" as "Oral Paper".
      award = plain_text(field(e, :award) || "").sub(/\A#{Regexp.escape(abbr)}\s+#{Regexp.escape(year)}\s+/i, "")
      {
        "key" => e.key.to_s,
        "title_html" => html_text(title),
        "title_text" => plain_text(title),
        "authors_html" => authors_html(e),
        "authors_full" => names(e).map { |n| n[:name] }.join(", "),
        "year" => field(e, :year).to_i,
        "month" => (MONTHS.index(month) || -1) + 1,
        "venue" => plain_text(venue),
        "abbr" => abbr,
        "award" => award,
        "url" => url,
        "pdf" => (pdf if pdf && pdf != url),
        "code" => field(e, :code),
        "preview" => field(e, :preview),
        "selected" => field(e, :selected) == "true",
        "areas" => areas & slugs,
      }
    end

    def names(e)
      return [] unless e[:author]

      e[:author].map do |n|
        if n.last.to_s == "others"
          { others: true }
        else
          first = plain_text(n.first)
          last = plain_text([n.prefix, n.last].compact.map(&:to_s).reject(&:empty?).join(" "))
          { name: [first, last].reject(&:empty?).join(" "), me: first == ME_FIRST && last == ME_LAST }
        end
      end
    end

    def authors_html(e)
      all = names(e)
      others = all.any? { |n| n[:others] }
      list = all.reject { |n| n[:others] }
      show = (0...list.size).to_a
      if list.size > MAX_AUTHORS
        me = list.index { |n| n[:me] }
        keep = [0, 1, 2]
        keep += me && me > 2 ? (me..[me + 2, list.size - 1].min).to_a : [list.size - 2, list.size - 1]
        keep << list.size - 1 unless others
        show = keep.uniq.sort
      end
      parts = []
      show.each_with_index do |i, j|
        parts << "…" if j.positive? && i > show[j - 1] + 1
        n = list[i]
        name = CGI.escapeHTML(n[:name])
        parts << (n[:me] ? "<b>#{name}</b>" : name)
      end
      if others
        parts << "et al."
      elsif show.last && show.last < list.size - 1
        parts << "…"
      end
      parts.join(", ")
    end
  end
end

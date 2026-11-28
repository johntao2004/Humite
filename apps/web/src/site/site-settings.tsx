// 共享站点配置查询驱动标题、索引元信息和页脚；公开页面范围单独判断。
// Shared site-settings queries drive title, indexing metadata and footer, with separate public-route classification.
import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { api, DEFAULT_SITE_SETTINGS } from '../api/client';
import { useI18n } from '../i18n/I18nContext';
import { normalizeAppLocale } from '../i18n/locale-resolution';
import { DEFAULT_LOCALE } from '../i18n/types';
import { Box, Typography } from '../ui/primitives';
import { tokens } from '../theme/tokens';

export function useSiteSettingsQuery(live = false) {
  return useQuery({queryKey:['site-settings'],queryFn:({signal})=>api.siteSettings(signal),
    staleTime:live?0:60_000,refetchInterval:live?15_000:false});
}
export function useSiteSettings() {
  const query=useSiteSettingsQuery();
  const data = query.data ?? DEFAULT_SITE_SETTINGS;
  return useMemo(() => ({
    ...data,
    defaultLanguage: normalizeAppLocale(data.defaultLanguage) ?? DEFAULT_LOCALE,
  }), [data]);
}
export function SiteMetadata() {
  const site=useSiteSettings();const {pathname}=useLocation();
  const { locale, t } = useI18n();
  useEffect(()=>{
    const localizedTagline = locale === 'en' && site.tagline === DEFAULT_SITE_SETTINGS.tagline
      ? t('common.defaultSiteTagline')
      : site.tagline;
    const localizedDescription = locale === 'en' && site.description === DEFAULT_SITE_SETTINGS.description
      ? t('common.defaultSiteDescription')
      : site.description;
    document.title=site.name+(localizedTagline?` · ${localizedTagline}`:'');
    const publicPage=pathname==='/'||pathname==='/library'||/^\/(categories|booklists|articles)(\/|$)/.test(pathname);
    for(const [name,content] of Object.entries({description:localizedDescription,keywords:site.keywords,robots:site.allowIndexing&&publicPage?'index, follow':'noindex, nofollow'})) {
      let meta=document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
      if(!meta){meta=document.createElement('meta');meta.name=name;document.head.append(meta);}meta.content=content;
    }
    let canonical=document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if(site.publicUrl&&publicPage){if(!canonical){canonical=document.createElement('link');canonical.rel='canonical';document.head.append(canonical);}canonical.href=site.publicUrl+pathname;}
    else canonical?.remove();
  },[locale,pathname,site,t]);
  return null;
}
export function SiteFooter() {
  const site=useSiteSettings();const {pathname}=useLocation();
  if(pathname.startsWith('/reader/')||pathname==='/virtual-library'||!(site.icpNumber||site.policeNumber||site.copyright||site.contactEmail))return null;
  return <Box component="footer" sx={{borderTop:1,borderColor:'divider',px:`${tokens.spacing[6]}px`,py:`${tokens.spacing[4]}px`,display:'flex',gap:2,flexWrap:'wrap',justifyContent:'center',color:'text.secondary'}}>
    {site.copyright&&<Typography variant="body2">{site.copyright}</Typography>}
    {site.icpNumber&&<Typography component="a" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer" variant="body2" color="inherit">{site.icpNumber}</Typography>}
    {site.policeNumber&&<Typography variant="body2">{site.policeNumber}</Typography>}
    {site.contactEmail&&<Typography component="a" href={`mailto:${site.contactEmail}`} variant="body2" color="inherit">{site.contactEmail}</Typography>}
  </Box>;
}

using System.Globalization;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace PdfEditor.Preview;

internal sealed class SpreadsheetDrawingLayout
{
    internal sealed record Picture(double X,double Y,double W,double H,byte[] Png,JsonElement Rule);
    internal readonly Picture[] Pictures;
    internal Rect Bounds { get; }
    internal Point Offset { get; }
    internal Size TextInset { get; }
    internal bool NeedsImageFiles => Pictures.Any(p=>p.Rule.ValueKind!=JsonValueKind.Object);

    internal SpreadsheetDrawingLayout(JsonElement selection)
    {
        Pictures=selection.TryGetProperty("pictures",out var images)
            ? images.EnumerateArray().Select(ReadPicture).ToArray() : [];
        if(Pictures.Length==0) return;
        var bounds=Rect.Empty;
        foreach(var p in Pictures) bounds.Union(new Rect(p.X,p.Y,p.W,p.H));
        Bounds=bounds;
        selection.TryGetProperty("grid",out var grid);
        double dx=bounds.Left-Number(grid,"left",bounds.Left);
        double dy=bounds.Top-Number(grid,"top",bounds.Top);
        Offset=new Point(Math.Max(0,dx),Math.Max(0,dy));
        TextInset=new Size(Math.Max(0,-dx),Math.Max(0,-dy));
    }

    private static Picture ReadPicture(JsonElement p)
    {
        p.TryGetProperty("rule",out var rule);
        return new(Number(p,"x",0),Number(p,"y",0),
            Math.Max(.01,Number(p,"w",p.GetProperty("width").GetInt32()*.75)),
            Math.Max(.01,Number(p,"h",p.GetProperty("height").GetInt32()*.75)),
            DecodePng(p.GetProperty("png").GetString()),rule);
    }

    internal static byte[] DecodePng(string? data)
    {
        const string prefix="data:image/png;base64,";
        if(data==null || !data.StartsWith(prefix,StringComparison.Ordinal) || data.Length>40_000_000)
            throw new InvalidDataException("복사된 PNG 그림을 읽을 수 없습니다.");
        return Convert.FromBase64String(data[prefix.Length..]);
    }

    private static double Number(JsonElement item,string key,double fallback) =>
        item.ValueKind==JsonValueKind.Object && item.TryGetProperty(key,out var field) &&
        field.TryGetDouble(out var n) && double.IsFinite(n) ? n : fallback;

    internal void WriteImages(string folder)
    {
        Directory.CreateDirectory(folder);
        var files=new StringBuilder("<xml xmlns:o='urn:schemas-microsoft-com:office:office'><o:MainFile HRef='../selection.htm'/>");
        for(int i=0;i<Pictures.Length;i++)
        {
            if(Pictures[i].Rule.ValueKind==JsonValueKind.Object) continue;
            string name=$"p{i}.png";
            File.WriteAllBytes(Path.Combine(folder,name),Pictures[i].Png);
            files.Append("<o:File HRef='").Append(name).Append("'/>");
        }
        File.WriteAllText(Path.Combine(folder,"filelist.xml"),files.Append("<o:File HRef='filelist.xml'/></xml>").ToString());
    }

    internal string OfficeGroup()
    {
        if(Pictures.Length==0) return "";
        var html=new StringBuilder("<!--[if gte vml 1]>");
        if(NeedsImageFiles) html.Append("<v:shapetype id='_x0000_t75' coordsize='21600,21600' o:spt='75' o:preferrelative='t' filled='f' stroked='f' path='m0,0l0,21600,21600,21600,21600,0xe'><v:path o:connecttype='rect'/></v:shapetype>");
        html.Append(CultureInfo.InvariantCulture,$"<v:group id='PDFGraphics' style='position:absolute;margin-left:{Offset.X:0.###}pt;margin-top:{Offset.Y:0.###}pt;width:{Bounds.Width:0.###}pt;height:{Bounds.Height:0.###}pt' coordorigin='0,0' coordsize='{Units(Bounds.Width)},{Units(Bounds.Height)}'>");
        for(int i=0;i<Pictures.Length;i++)
        {
            var p=Pictures[i];
            if(p.Rule.ValueKind==JsonValueKind.Object)
            {
                var r=p.Rule;
                string color=r.GetProperty("color").GetString()??"";
                if(color.Length!=7 || color[0]!='#' || !color[1..].All(Uri.IsHexDigit))
                    throw new InvalidDataException("선 색상을 읽을 수 없습니다.");
                var box=Box(Number(r,"x",p.X),Number(r,"y",p.Y),Number(r,"w",p.W),Number(r,"h",p.H),i);
                html.Append($"<v:rect id='Line{i+1}' style='{box}' fillcolor='{color}' stroked='f'/>");
            }
            else
            {
                var box=Box(p.X,p.Y,p.W,p.H,i);
                html.Append($"<v:shape id='Picture{i+1}' type='#_x0000_t75' style='{box}'><v:imagedata src='selection.files/p{i}.png' o:title=''/><x:ClientData ObjectType='Pict'><x:CF>Bitmap</x:CF><x:AutoPict/></x:ClientData></v:shape>");
            }
        }
        return html.Append("<x:ClientData ObjectType='Group'><x:SizeWithCells/></x:ClientData></v:group><![endif]-->").ToString();
    }

    private static long Units(double pt)=>(long)Math.Round(pt*100);
    private string Box(double x,double y,double w,double h,int z) => FormattableString.Invariant(
        $"position:absolute;left:{Units(x-Bounds.Left)};top:{Units(y-Bounds.Top)};width:{Math.Max(1,Units(w))};height:{Math.Max(1,Units(h))};z-index:{z+1}");

    internal byte[] GraphicsPng()
    {
        if(Pictures.Length==1) return Pictures[0].Png;
        double scale=Math.Min(2,Math.Min(3072/Math.Max(Bounds.Width,Bounds.Height),Math.Sqrt(4_000_000/(Bounds.Width*Bounds.Height))));
        var visual=new DrawingVisual();
        using(var dc=visual.RenderOpen())
            foreach(var p in Pictures)
                dc.DrawImage(ReadBitmap(p.Png),new Rect((p.X-Bounds.X)*scale,(p.Y-Bounds.Y)*scale,p.W*scale,p.H*scale));
        var bitmap=new RenderTargetBitmap(Math.Max(1,(int)Math.Ceiling(Bounds.Width*scale)),Math.Max(1,(int)Math.Ceiling(Bounds.Height*scale)),96,96,PixelFormats.Pbgra32);
        bitmap.Render(visual);
        var enc=new PngBitmapEncoder();enc.Frames.Add(BitmapFrame.Create(bitmap));
        using var output=new MemoryStream();enc.Save(output);return output.ToArray();
    }

    internal static BitmapSource ReadBitmap(byte[] png)
    {
        using var input=new MemoryStream(png,false);
        return BitmapFrame.Create(input,BitmapCreateOptions.PreservePixelFormat,BitmapCacheOption.OnLoad);
    }
}
